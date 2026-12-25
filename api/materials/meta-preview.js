'use strict';

const { getBearerToken, verifySupabaseUser, readConfig } = require('../../lib/supabase-ai-gateway');
const { getOperatorUser } = require('../../lib/operator-access');

const DEFAULT_CLOUDFLARE_ACCOUNT_ID = 'f4df9240194ca588762b344f6a7905c1';
const META_IMAGE_HOSTS = ['fbcdn.net', 'fbsbx.com', 'metaaiusercontent.com'];

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'private, no-store, max-age=0');
  res.setHeader('vary', 'Authorization, Cookie');
  res.end(JSON.stringify(payload));
}

function isMetaAiShareUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    return url.protocol === 'https:' &&
      (url.hostname === 'meta.ai' || url.hostname === 'www.meta.ai') &&
      /^\/share\/m\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname);
  } catch { return false; }
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x2f;/gi, '/').replace(/&#x3d;/gi, '=')
    .replace(/\\u0026/gi, '&').replace(/\\u003d/gi, '=')
    .replace(/\\\//g, '/');
}

function parseTagAttributes(tag) {
  const attrs = {};
  String(tag || '').replace(/([^\\s=/>]+)\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))/g,
    (_match, name, doubleQuoted, singleQuoted, bare) => {
      attrs[String(name).toLowerCase()] = decodeHtml(doubleQuoted ?? singleQuoted ?? bare ?? '');
      return _match;
    });
  return attrs;
}

function isAllowedMetaImageUrl(raw) {
  try {
    const url = new URL(decodeHtml(raw));
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      META_IMAGE_HOSTS.some(domain => host === domain || host.endsWith('.' + domain));
  } catch { return false; }
}

function extractRenderedMetaImage(html) {
  const tags = String(html || '').match(/<img\\b[^>]*>/gi) || [];
  const candidates = [];
  for (const tag of tags) {
    const attrs = parseTagAttributes(tag);
    const src = attrs.src || '';
    if (!isAllowedMetaImageUrl(src)) continue;
    const url = new URL(src);
    if (!candidates.some(item => item.url === url.href)) {
      candidates.push({ url: url.href, alt: attrs.alt || '', priority: attrs.alt === 'Shared media' ? 1 : 0 });
    }
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.url || null;
}

async function currentUser(req) {
  const operator = getOperatorUser(req);
  if (operator) return operator;
  const config = readConfig();
  if (!config) return null;
  const token = getBearerToken(req);
  if (!token) return null;
  return verifySupabaseUser({ token, config });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  const rawUrl = String(req.query?.url || '').trim();
  if (!isMetaAiShareUrl(rawUrl)) {
    return send(res, 400, { error: 'Chỉ hỗ trợ link chia sẻ ảnh công khai dạng https://www.meta.ai/share/m/…' });
  }

  let user;
  try { user = await currentUser(req); }
  catch {
    return send(res, 503, { error: 'Dịch vụ xác thực đang tạm thời không phản hồi. Hãy thử lại sau.' });
  }
  if (!user) return send(res, 401, { error: 'Hãy đăng nhập Geed trước khi xem ảnh Meta.' });

  const token = String(process.env.GEED_BROWSER_RENDERING_API_TOKEN || process.env.GEED_AI_CLOUDFLARE_API_KEY || '').trim();
  const accountId = String(process.env.GEED_CLOUDFLARE_ACCOUNT_ID || DEFAULT_CLOUDFLARE_ACCOUNT_ID).trim();
  if (!token) {
    return send(res, 503, {
      error: 'Geed chưa có khóa Cloudflare Browser Rendering. Cần cấu hình GEED_BROWSER_RENDERING_API_TOKEN trong Vercel Preview.',
      code: 'META_RENDERER_NOT_CONFIGURED'
    });
  }

  try {
    const response = await fetch(
      'https://api.cloudflare.com/client/v4/accounts/' + accountId + '/browser-rendering/content',
      {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({
          url: rawUrl,
          gotoOptions: { waitUntil: 'domcontentloaded', timeout: 60000 },
          waitForSelector: {
            selector: 'img[src*="fbcdn.net"], img[src*="fbsbx.com"], img[src*="metaaiusercontent.com"]',
            visible: true,
            timeout: 20000
          },
          bestAttempt: true,
          actionTimeout: 30000,
          viewport: { width: 1440, height: 1000 }
        }),
        signal: AbortSignal.timeout(70000)
      }
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.success === false) {
      const messages = Array.isArray(payload.errors) ? payload.errors.map(item => item.message).filter(Boolean) : [];
      const message = response.status === 401 || response.status === 403
        ? 'Khóa Cloudflare hiện tại chưa có quyền Browser Rendering. Cần cấp quyền Browser Run - Edit cho khóa dùng riêng của Geed.'
        : messages[0] || 'Cloudflare chưa dựng được trang chia sẻ Meta. Hãy thử lại sau.';
      return send(res, response.status === 401 || response.status === 403 ? 503 : 502, {
        error: message,
        code: response.status === 401 || response.status === 403 ? 'META_RENDERER_PERMISSION' : 'META_RENDER_FAILED'
      });
    }

    const imageUrl = extractRenderedMetaImage(payload.result || '');
    if (!imageUrl) {
      return send(res, 502, {
        error: 'Meta đã mở trang nhưng chưa cung cấp ảnh chia sẻ công khai trong lần tải này.',
        code: 'META_IMAGE_NOT_FOUND'
      });
    }

    // This CDN URL is intentionally transient and is never written to Notion.
    // The permanent Meta share URL remains the only value stored by the library.
    return send(res, 200, { imageUrl, source: 'meta-share', persistent: false });
  } catch (error) {
    return send(res, 502, {
      error: error?.name === 'TimeoutError'
        ? 'Meta mất quá nhiều thời gian để dựng ảnh. Hãy thử tải lại.'
        : 'Không thể dựng ảnh Meta lúc này. Hãy thử lại sau.',
      code: 'META_RENDER_UNAVAILABLE'
    });
  }
};

module.exports._test = {
  isMetaAiShareUrl, decodeHtml, parseTagAttributes, isAllowedMetaImageUrl, extractRenderedMetaImage
};
