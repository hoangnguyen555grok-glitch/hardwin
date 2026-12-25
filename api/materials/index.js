'use strict';

const { getBearerToken, verifySupabaseUser, readConfig } = require('../../lib/supabase-ai-gateway');
const { getOperatorUser } = require('../../lib/operator-access');
const { buildMaterialPage, normalizeMaterial, plainText } = require('../../lib/notion-materials');

const DEFAULT_DATA_SOURCE_ID = '421d38d6-eafa-8116-8ec2-000bff1b1ed1';
const NOTION_VERSION = '2026-03-11';

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('vary', 'Authorization, Cookie');
  res.end(JSON.stringify(payload));
}
function notionConfig(env = process.env) {
  const token = String(env.GEED_NOTION_API_TOKEN || '').trim();
  const dataSourceId = String(env.GEED_NOTION_DATA_SOURCE_ID || DEFAULT_DATA_SOURCE_ID).trim();
  if (!token || !/^[a-f0-9-]{32,36}$/i.test(dataSourceId)) return null;
  return { token, dataSourceId };
}
async function notionRequest(config, method, path, body) {
  const response = await fetch('https://api.notion.com/v1' + path, {
    method,
    headers: {
      authorization: 'Bearer ' + config.token,
      'notion-version': NOTION_VERSION,
      'content-type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error('Notion API request failed.');
    error.status = response.status;
    error.notionCode = payload.code || '';
    throw error;
  }
  return payload;
}

const MAX_REMOTE_IMAGE_BYTES = 20 * 1024 * 1024;
const REMOTE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp']);

function safeRemoteImageUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return false; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.invalid') ||
      /^[0-9]{1,3}(?:\.[0-9]{1,3}){3}$/.test(host) || host.includes(':')) return false;
  return true;
}

const MAX_REMOTE_PAGE_BYTES = 2 * 1024 * 1024;

function decodeHtmlAttribute(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function extractMetaImageUrls(html, baseUrl) {
  const candidates = [];
  const tags = String(html || '').match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = {};
    tag.replace(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
      (_match, name, doubleQuoted, singleQuoted, bare) => {
        attrs[String(name).toLowerCase()] = decodeHtmlAttribute(doubleQuoted ?? singleQuoted ?? bare ?? '');
        return _match;
      });
    const key = String(attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'].includes(key)) {
      if (attrs.content) candidates.push(attrs.content);
    }
  }
  const linkTags = String(html || '').match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const attrs = {};
    tag.replace(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
      (_match, name, doubleQuoted, singleQuoted, bare) => {
        attrs[String(name).toLowerCase()] = decodeHtmlAttribute(doubleQuoted ?? singleQuoted ?? bare ?? '');
        return _match;
      });
    if (String(attrs.rel || '').toLowerCase().split(/\s+/).includes('image_src') && attrs.href) candidates.push(attrs.href);
  }
  const resolved = [];
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate, baseUrl);
      if (safeRemoteImageUrl(url.href) && !resolved.includes(url.href)) resolved.push(url.href);
    } catch {}
  }
  return resolved;
}

function isMetaAiShareUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl || ''));
    return url.protocol === 'https:' && (url.hostname === 'meta.ai' || url.hostname === 'www.meta.ai') &&
      /^\\/share\\/m\\/[a-zA-Z0-9_-]+\\/?$/.test(url.pathname);
  } catch { return false; }
}

function extractMetaSharedImageUrls(html) {
  const source = String(html || '')
    .split('\\u0026').join('&').split('\\u003d').join('=')
    .split('\\/').join('/').replace(/&amp;/gi, '&');
  const candidates = [];
  const tokens = source.match(new RegExp("https?://[^\\\"'\\\\s<>\\\\\\\\]+", 'gi')) || [];
  for (const token of tokens) {
    const candidate = token.replace(/[),;]+$/g, '');
    try {
      const url = new URL(candidate);
      const host = url.hostname.toLowerCase();
      if (url.protocol !== 'https:' || !(host === 'fbcdn.net' || host.endsWith('.fbcdn.net'))) continue;
      if (!new RegExp("\\\\.(?:jpe?g|png|webp|gif|avif)$", 'i').test(url.pathname)) continue;
      if (!safeRemoteImageUrl(url.href) || candidates.includes(url.href)) continue;
      candidates.push(url.href);
    } catch {}
  }
  return candidates;
}

async function fetchRemoteResponse(rawUrl) {
  let currentUrl = String(rawUrl || '').trim();
  let response;
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!safeRemoteImageUrl(currentUrl)) throw new Error('Nguồn phải là HTTPS công khai an toàn.');
    response = await fetch(currentUrl, {
      method: 'GET', redirect: 'manual',
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8,text/html;q=0.6,application/xhtml+xml;q=0.5' },
      signal: AbortSignal.timeout(20000)
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url: currentUrl };
    const location = response.headers.get('location');
    if (!location || redirects === 3) throw new Error('Nguồn chuyển hướng quá nhiều lần.');
    currentUrl = new URL(location, currentUrl).href;
  }
  throw new Error('Không thể mở nguồn ảnh.');
}

async function fetchRemoteImage(rawUrl, allowPage = true) {
  const { response, url } = await fetchRemoteResponse(rawUrl);
  if (!response?.ok) throw new Error('Nguồn ảnh hiện không thể tải xuống.');
  const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (REMOTE_IMAGE_TYPES.has(contentType)) {
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REMOTE_IMAGE_BYTES) throw new Error('Ảnh vượt quá giới hạn 20 MB.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_REMOTE_IMAGE_BYTES) throw new Error('Ảnh trống hoặc vượt quá giới hạn 20 MB.');
    const pathname = new URL(url).pathname;
    let filename = pathname.slice(pathname.lastIndexOf('/') + 1).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!/\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(filename)) {
      const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp' })[contentType];
      filename = 'geed-material.' + extension;
    }
    return { bytes, filename, contentType, resolvedUrl: url };
  }
  if (allowPage && ['text/html', 'application/xhtml+xml'].includes(contentType)) {
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REMOTE_PAGE_BYTES) throw new Error('Trang web quá lớn để tìm ảnh xem trước.');
    const pageBytes = Buffer.from(await response.arrayBuffer());
    if (!pageBytes.length || pageBytes.length > MAX_REMOTE_PAGE_BYTES) throw new Error('Trang web quá lớn để tìm ảnh xem trước.');
    const pageHtml = pageBytes.toString('utf8');
    const imageUrls = extractMetaImageUrls(pageHtml, url);
    // Meta AI share pages render the artwork dynamically and may omit Open Graph tags.
    // Only for the exact public share URL shape, accept image URLs embedded in the
    // page response from Meta's Facebook CDN; never scrape arbitrary third-party pages.
    if (!imageUrls.length && isMetaAiShareUrl(url)) {
      imageUrls.push(...extractMetaSharedImageUrls(pageHtml));
    }
    if (!imageUrls.length) throw new Error(isMetaAiShareUrl(url)
      ? 'Meta AI không đưa ảnh vào phản hồi máy chủ. Chưa thể sao lưu tự động link này; hãy thử lại khi Meta cung cấp ảnh trong trang chia sẻ.'
      : 'Trang web không công khai ảnh xem trước (og:image). Hãy dán link ảnh trực tiếp hoặc đính kèm ảnh trong Tệp Notion.');
    let lastError = null;
    for (const imageUrl of imageUrls.slice(0, 5)) {
      try { return await fetchRemoteImage(imageUrl, false); }
      catch (error) { lastError = error; }
    }
    throw lastError || new Error('Không tải được ảnh xem trước từ trang web.');
  }
  throw new Error('Liên kết không phải ảnh trực tiếp và trang web không cung cấp ảnh xem trước được hỗ trợ.');
}

async function uploadRemoteImageToNotion(config, rawUrl) {
  const image = await fetchRemoteImage(rawUrl);
  const { bytes, filename, contentType } = image;
  const created = await notionRequest(config, 'POST', '/file_uploads', {
    mode: 'single_part', filename, content_type: contentType
  });
  if (!created || !created.id) throw new Error('Notion không tạo được phiên tải ảnh lên.');
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: contentType }), filename);
  const uploadResponse = await fetch('https://api.notion.com/v1/file_uploads/' + created.id + '/send', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + config.token, 'notion-version': NOTION_VERSION },
    body: form,
    signal: AbortSignal.timeout(30000)
  });
  if (!uploadResponse.ok) throw new Error('Notion từ chối nhận tệp ảnh.');
  const completed = await notionRequest(config, 'GET', '/file_uploads/' + created.id);
  if (completed.status && completed.status !== 'uploaded') throw new Error('Notion chưa xác nhận nhận đủ ảnh.');
  return { id: created.id, filename, contentType, size: bytes.length, resolvedUrl: image.resolvedUrl };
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
const UUID_OWNER_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readNotionCursor(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new Error('Cursor không hợp lệ.');
  const cursor = value.trim();
  if (cursor.length > 4096 || Array.from(cursor).some(character => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  })) {
    throw new Error('Cursor không hợp lệ.');
  }
  return cursor;
}

function materialVisibleToUser(page, userId) {
  const id = String(userId || '').trim();
  if (!id) return false;
  const owner = plainText(page?.properties?.['Người tạo']).trim();
  // UUID values are private Supabase owner IDs. Text labels such as "Dola AI"
  // are creator/source attribution, not account IDs, so keep them visible.
  return !owner || owner === id || !UUID_OWNER_RE.test(owner);
}

function notionError(res, error) {
  if (error?.status === 401 || error?.status === 403 || error?.notionCode === 'object_not_found') {
    return send(res, 502, {
      error: 'Notion chưa cấp quyền cho Geed. Hãy chia sẻ bảng Thư viện vật liệu cho kết nối Geed và kiểm tra quyền đọc/ghi.',
      code: 'NOTION_ACCESS_NOT_GRANTED'
    });
  }
  return send(res, 502, {
    error: 'Không thể kết nối Notion lúc này. Vui lòng thử lại sau.',
    code: 'NOTION_API_UNAVAILABLE'
  });
}

module.exports = async function handler(req, res) {
  const notion = notionConfig();

  if (req.method === 'GET') {
    if (!notion) return send(res, 200, {
      notionAvailable: false, items: [],
      message: 'Notion chưa được cấu hình trong Geed.'
    });
    let user;
    try { user = await currentUser(req); }
    catch {
      return send(res, 503, {
        notionAvailable: true,
        error: 'Dịch vụ xác thực đang tạm thời không phản hồi. Phiên đăng nhập chưa bị mất; hãy thử lại sau.',
        code: 'AUTH_SERVICE_UNAVAILABLE'
      });
    }
    if (!user) return send(res, 401, {
      notionAvailable: true, error: 'Hãy đăng nhập Google trong Geed trước.'
    });
    let cursor;
    try {
      cursor = readNotionCursor(req.query?.cursor);
    } catch {
      return send(res, 400, { error: 'Cursor không hợp lệ.' });
    }
    try {
      const body = {
        page_size: 100,
        sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }]
      };
      if (cursor) body.start_cursor = cursor;
      const result = await notionRequest(notion, 'POST',
        '/data_sources/' + notion.dataSourceId + '/query', body);
      const items = (result.results || [])
        .filter(page => materialVisibleToUser(page, user.id))
        .map(normalizeMaterial);
      return send(res, 200, {
        notionAvailable: true,
        items,
        nextCursor: result.has_more ? result.next_cursor : null
      });
    } catch (error) {
      return notionError(res, error);
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST');
    return send(res, 405, { error: 'Method not allowed.' });
  }
  if (!notion) return send(res, 503, {
    error: 'Geed chưa được kết nối Notion. Cần thêm GEED_NOTION_API_TOKEN trong Vercel.',
    code: 'NOTION_NOT_CONFIGURED'
  });
  let user;
  try { user = await currentUser(req); }
  catch {
    return send(res, 503, {
      error: 'Dịch vụ xác thực đang tạm thời không phản hồi. Phiên đăng nhập chưa bị mất; hãy thử lại sau.',
      code: 'AUTH_SERVICE_UNAVAILABLE'
    });
  }
  if (!user) return send(res, 401, { error: 'Hãy đăng nhập Google trước khi lưu vật liệu.' });

  let body;
  try {
    body = req.body && typeof req.body === 'object'
      ? req.body : (typeof req.body === 'string' ? JSON.parse(req.body) : {});
  } catch {
    return send(res, 400, { error: 'Dữ liệu gửi lên không hợp lệ.' });
  }

  try {
    const payload = buildMaterialPage(body, user.id);
    payload.parent.data_source_id = notion.dataSourceId;
    let assetUploadWarning = null;
    const imageMaterial = !['Video', 'Âm thanh', 'Giọng đọc', 'Nhạc', 'Hiệu ứng âm thanh', 'Font', 'Mô hình 3D'].includes(body.type);
    const remoteImageUrls = imageMaterial
      ? [...new Set([body.previewUrl, body.fileUrl, body.sourceUrl].map(value => String(value || '').trim()).filter(Boolean))]
      : [];
    if (remoteImageUrls.length) {
      let uploaded = null;
      let lastUploadError = null;
      for (const remoteImageUrl of remoteImageUrls) {
        try {
          uploaded = await uploadRemoteImageToNotion(notion, remoteImageUrl);
          break;
        } catch (uploadError) {
          lastUploadError = uploadError;
        }
      }
      if (uploaded) {
        payload.properties['Tệp Notion'] = {
          files: [{ type: 'file_upload', file_upload: { id: uploaded.id }, name: uploaded.filename }]
        };
        payload.properties['Lưu trữ'] = { select: { name: 'Notion' } };
        payload.properties['Định dạng'] = { rich_text: [{ type: 'text', text: { content: uploaded.contentType } }] };
        payload.properties['Dung lượng MB'] = { number: Math.round(uploaded.size / 1048576 * 100) / 100 };
      } else {
        // Preserve source URLs, but never mark a link-only item as backed up.
        assetUploadWarning = lastUploadError?.message || 'Không thể sao lưu ảnh vào Notion.';
      }
    }
    const page = await notionRequest(notion, 'POST', '/pages', payload);
    return send(res, 201, {
      item: normalizeMaterial(page),
      notionAvailable: true,
      attachFileInNotion: true,
      assetUploadWarning
    });
  } catch (error) {
    if (!error?.status && !error?.notionCode) {
      return send(res, 400, { error: error.message || 'Vật liệu chưa hợp lệ.' });
    }
    return notionError(res, error);
  }
};

module.exports._test = { notionConfig, materialVisibleToUser, readNotionCursor, safeRemoteImageUrl, extractMetaImageUrls, isMetaAiShareUrl, extractMetaSharedImageUrls, fetchRemoteImage, MAX_REMOTE_IMAGE_BYTES, MAX_REMOTE_PAGE_BYTES, NOTION_VERSION, DEFAULT_DATA_SOURCE_ID };
