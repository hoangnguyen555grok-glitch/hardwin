'use strict';

const { getBearerToken, verifySupabaseUser, readConfig } = require('../../lib/supabase-ai-gateway');
const { getOperatorUser } = require('../../lib/operator-access');

const META_IMAGE_HOSTS = ['fbcdn.net', 'fbsbx.com', 'metaaiusercontent.com'];

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'private, no-store, max-age=0');
  res.setHeader('vary', 'Authorization, Cookie');
  res.end(JSON.stringify(payload));
}

function sendImage(res, bytes, contentType) {
  res.statusCode = 200;
  res.setHeader('content-type', contentType);
  res.setHeader('content-length', String(bytes.length));
  res.setHeader('cache-control', 'private, no-store, max-age=0');
  res.setHeader('vary', 'Authorization, Cookie');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('cross-origin-resource-policy', 'same-origin');
  res.end(bytes);
}

const MAX_PREVIEW_IMAGE_BYTES = 20 * 1024 * 1024;
const PREVIEW_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp']);

async function fetchMetaImage(rawUrl, fetchImpl = fetch) {
  let currentUrl = rawUrl;
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    if (!isAllowedMetaImageUrl(currentUrl)) throw new Error('Meta image URL is not allowed.');
    const response = await fetchImpl(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8' },
      signal: AbortSignal.timeout(25000)
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location || redirects === 3) throw new Error('Meta image redirected too many times.');
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }
    if (!response.ok) throw new Error('Meta CDN did not return the preview image.');
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!PREVIEW_IMAGE_TYPES.has(contentType)) throw new Error('Meta CDN returned a non-image response.');
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_PREVIEW_IMAGE_BYTES) throw new Error('Meta preview image is too large.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_PREVIEW_IMAGE_BYTES) throw new Error('Meta preview image is empty or too large.');
    return { bytes, contentType };
  }
  throw new Error('Could not fetch Meta preview image.');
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
  String(tag || '').replace(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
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
  const tags = String(html || '').match(/<img\b[^>]*>/gi) || [];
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

  const workerUrl = String(process.env.GEED_META_PREVIEW_URL || '').trim();
  const secret = String(process.env.GEED_META_PREVIEW_SECRET || '').trim();
  let worker;
  try { worker = new URL(workerUrl); } catch {}
  if (!worker || worker.protocol !== 'https:' || !worker.hostname.endsWith('.workers.dev') || !secret) {
    return send(res, 503, {
      error: 'Geed chưa cấu hình dịch vụ dựng ảnh Meta riêng. Hãy kiểm tra hai biến GEED_META_PREVIEW_URL và GEED_META_PREVIEW_SECRET trong Vercel Preview.',
      code: 'META_RENDERER_NOT_CONFIGURED'
    });
  }

  try {
    const response = await fetch(worker.href, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
      body: JSON.stringify({ url: rawUrl }),
      signal: AbortSignal.timeout(70000)
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 429) {
      res.setHeader('retry-after', String(payload.retryAfter || 12));
      return send(res, 429, {
        error: 'Dịch vụ xem trước Meta đang bận. Geed sẽ thử lại sau ít giây.',
        code: 'META_RENDER_RATE_LIMIT'
      });
    }
    if (!response.ok || !isAllowedMetaImageUrl(payload.imageUrl)) {
      const message = response.status === 401 || response.status === 403
        ? 'Dịch vụ dựng ảnh Meta chưa xác thực được với Cloudflare.'
        : payload.error || 'Cloudflare chưa dựng được ảnh xem trước từ Meta. Hãy thử lại sau.';
      return send(res, 502, {
        error: message,
        code: response.status === 401 || response.status === 403 ? 'META_RENDERER_AUTH_FAILED' : 'META_RENDER_FAILED'
      });
    }

    // The CDN URL is transient and is never written to Notion. For the UI, proxy
    // the image through this authenticated endpoint so browser CORS/hotlink rules
    // and CDN referrer checks cannot leave the preview blank.
    if (String(req.query?.format || '').toLowerCase() === 'image') {
      try {
        const image = await fetchMetaImage(payload.imageUrl);
        return sendImage(res, image.bytes, image.contentType);
      } catch {
        return send(res, 502, {
          error: 'Meta đã tìm thấy ảnh nhưng Geed không tải được ảnh từ CDN. Hãy thử lại sau.',
          code: 'META_IMAGE_PROXY_FAILED'
        });
      }
    }
    return send(res, 200, { imageUrl: payload.imageUrl, source: 'meta-share', persistent: false });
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
  isMetaAiShareUrl, decodeHtml, parseTagAttributes, isAllowedMetaImageUrl, extractRenderedMetaImage,
  fetchMetaImage, MAX_PREVIEW_IMAGE_BYTES, PREVIEW_IMAGE_TYPES
};
