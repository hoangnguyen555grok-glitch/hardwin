'use strict';

const { getBearerToken, verifySupabaseUser, readConfig } = require('../../lib/supabase-ai-gateway');
const { getOperatorUser } = require('../../lib/operator-access');
const { plainText } = require('../../lib/notion-materials');

const NOTION_VERSION = '2026-03-11';
const DEFAULT_DATA_SOURCE_ID = '421d38d6-eafa-8116-8ec2-000bff1b1ed1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'
]);
const ATTACHMENT_MIME_TYPES = new Set([
  ...IMAGE_MIME_TYPES,
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/opus',
  'audio/aac', 'audio/flac', 'audio/mp4', 'audio/webm',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/ogg',
  'application/pdf', 'application/zip', 'application/octet-stream',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'font/ttf', 'font/otf', 'font/woff', 'font/woff2', 'application/font-woff', 'application/font-woff2'
]);
const IMAGE_EXTENSION_TYPES = Object.freeze({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp'
});

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('vary', 'Authorization, Cookie');
  res.end(JSON.stringify(payload));
}

function isAllowedNotionFileUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return false; }
  return url.protocol === 'https:' &&
    !url.username && !url.password &&
    !url.port &&
    /^prod-files-secure\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/i.test(url.hostname);
}

function canReadMaterial(page, userId, dataSourceId = DEFAULT_DATA_SOURCE_ID) {
  const parentDataSourceId = String(page?.parent?.data_source_id || '').trim();
  if (!parentDataSourceId || parentDataSourceId !== dataSourceId) return false;
  const owner = plainText(page?.properties?.['Người tạo']).trim();
  return !owner || owner === userId || !UUID_RE.test(owner);
}

function isSafePublicImageUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return false; }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  // Only public HTTPS hostnames are fetched server-side. Reject literal IPs
  // and local/reserved hostnames to prevent SSRF into private networks.
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.invalid') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) return false;
  return !url.hash;
}

function isAllowedMaterialPreviewUrl(raw) {
  return isSafePublicImageUrl(raw);
}

function getNotionAttachment(page) {
  const files = page?.properties?.['Tệp Notion']?.files;
  if (!Array.isArray(files)) return null;
  const entry = files.find(file => file && file.type === 'file' && file.file?.url);
  if (!entry || !isAllowedNotionFileUrl(entry.file.url)) return null;
  return { name: String(entry.name || 'geed-material'), url: entry.file.url, source: 'notion' };
}

function getNotionImageFile(page) {
  // Keep the stored filename as metadata; validate the actual upstream MIME
  // before returning inline image bytes so extensionless image uploads work.
  return getNotionAttachment(page);
}

function getMaterialImageSource(page) {
  // A Notion attachment is the durable master copy. Notion's signed URL is
  // refreshed by reading the page on every proxy request; never fall back to
  // an old external preview URL when a Notion file is present.
  const notionFile = getNotionImageFile(page);
  if (notionFile) return notionFile;

  const previewUrl = page?.properties?.['Link xem trước']?.url;
  if (previewUrl && isAllowedMaterialPreviewUrl(previewUrl)) {
    const pathname = new URL(previewUrl).pathname;
    const name = pathname.slice(pathname.lastIndexOf('/') + 1) || 'material-preview';
    return { name, url: previewUrl, source: 'preview' };
  }
  const originalUrl = page?.properties?.['Link tệp gốc']?.url;
  if (originalUrl && isSafePublicImageUrl(originalUrl)) {
    const pathname = new URL(originalUrl).pathname;
    const name = pathname.slice(pathname.lastIndexOf('/') + 1) || 'material-image';
    return { name, url: originalUrl, source: 'external' };
  }
  return null;
}

function imageMimeType(contentType, fileName) {
  const supplied = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (IMAGE_MIME_TYPES.has(supplied)) return supplied;
  if (supplied && supplied !== 'application/octet-stream') return null;
  const extension = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  return IMAGE_EXTENSION_TYPES[extension] || null;
}

const ATTACHMENT_EXTENSION_TYPES = Object.freeze({
  ...IMAGE_EXTENSION_TYPES,
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/opus',
  aac: 'audio/aac', flac: 'audio/flac', m4a: 'audio/mp4', mp4: 'video/mp4',
  webm: 'video/webm', mov: 'video/quicktime', pdf: 'application/pdf', zip: 'application/zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2'
});

function attachmentMimeType(contentType, fileName) {
  const supplied = String(contentType || '').split(';')[0].trim().toLowerCase();
  const extension = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  if (['text/html', 'application/xhtml+xml', 'image/svg+xml', 'text/javascript', 'application/javascript'].includes(supplied)) return null;
  if (ATTACHMENT_MIME_TYPES.has(supplied)) return supplied;
  if (!supplied || supplied === 'application/octet-stream') return ATTACHMENT_EXTENSION_TYPES[extension] || 'application/octet-stream';
  return ATTACHMENT_EXTENSION_TYPES[extension] || 'application/octet-stream';
}

function safeDownloadFilename(value) {
  const name = String(value || 'geed-material').replace(/[\\/\r\n\0]/g, '_').trim().slice(0, 180);
  return name || 'geed-material';
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  const id = String(req.query?.id || '').trim();
  if (!UUID_RE.test(id)) return send(res, 400, { error: 'Mã vật liệu không hợp lệ.' });

  let user = getOperatorUser(req);
  if (!user) {
    const config = readConfig();
    if (!config) return send(res, 503, { error: 'Dịch vụ đăng nhập chưa sẵn sàng.' });
    const token = getBearerToken(req);
    if (!token) return send(res, 401, { error: 'Hãy đăng nhập Google hoặc mở phiên điều khiển trước khi tải ảnh.' });
    try { user = await verifySupabaseUser({ token, config }); }
    catch {
      return send(res, 503, {
        error: 'Dịch vụ xác thực đang tạm thời không phản hồi. Phiên đăng nhập chưa bị mất; hãy thử tải ảnh lại.',
        code: 'AUTH_SERVICE_UNAVAILABLE'
      });
    }
  }
  if (!user?.id) return send(res, 401, { error: 'Không xác định được tài khoản đang đăng nhập.' });

  const notionToken = String(process.env.GEED_NOTION_API_TOKEN || '').trim();
  if (!notionToken) return send(res, 503, { error: 'Geed chưa được kết nối với Notion.' });

  try {
    const pageResponse = await fetch('https://api.notion.com/v1/pages/' + id, {
      headers: { authorization: 'Bearer ' + notionToken, 'notion-version': NOTION_VERSION },
      signal: AbortSignal.timeout(15000)
    });
    if (!pageResponse.ok) {
      return send(res, pageResponse.status === 404 ? 404 : 502, {
        error: pageResponse.status === 404
          ? 'Không tìm thấy vật liệu trong Notion.'
          : 'Không đọc được thông tin vật liệu từ Notion.'
      });
    }
    const page = await pageResponse.json();
    const dataSourceId = String(process.env.GEED_NOTION_DATA_SOURCE_ID || DEFAULT_DATA_SOURCE_ID).trim();
    if (!canReadMaterial(page, user.id, dataSourceId)) {
      return send(res, 404, { error: 'Không tìm thấy vật liệu trong thư viện của tài khoản này.' });
    }

    const downloadRequested = String(req.query?.download || '') === '1';
    const file = downloadRequested ? getNotionAttachment(page) : getMaterialImageSource(page);
    if (!file) return send(res, 404, { error: downloadRequested
      ? 'Vật liệu này chưa có bản sao tệp được lưu trong Notion.'
      : 'Vật liệu chưa có ảnh xem trước hoặc tệp ảnh được hỗ trợ.' });

    let upstreamUrl = file.url;
    let upstream;
    for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
      if (!isSafePublicImageUrl(upstreamUrl)) return send(res, 400, { error: 'Đường dẫn ảnh không phải HTTPS công khai an toàn.' });
      upstream = await fetch(upstreamUrl, {
        method: 'GET', redirect: 'manual',
        headers: { accept: downloadRequested ? '*/*' : 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8' },
        signal: AbortSignal.timeout(20000)
      });
      if (![301, 302, 303, 307, 308].includes(upstream.status)) break;
      const location = upstream.headers.get('location');
      if (!location || redirectCount === 3) return send(res, 502, { error: 'Nguồn ảnh chuyển hướng quá nhiều lần hoặc thiếu địa chỉ đích.' });
      upstreamUrl = new URL(location, upstreamUrl).href;
    }
    if (!upstream?.ok) return send(res, 502, { error: 'Nguồn ảnh xem trước hoặc Notion không cung cấp được ảnh.' });

    const mimeType = downloadRequested
      ? attachmentMimeType(upstream.headers.get('content-type'), file.name)
      : imageMimeType(upstream.headers.get('content-type'), file.name);
    if (!mimeType) return send(res, 415, { error: 'Định dạng tệp này chưa được hỗ trợ để tải xuống an toàn.' });

    const maxBytes = downloadRequested ? MAX_ATTACHMENT_BYTES : MAX_IMAGE_BYTES;
    const length = Number(upstream.headers.get('content-length'));
    if (Number.isFinite(length) && length > maxBytes) {
      return send(res, 413, { error: downloadRequested ? 'Tệp vượt quá giới hạn tải an toàn 50 MB.' : 'Ảnh vượt quá giới hạn tải an toàn 25 MB.' });
    }

    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (!bytes.length) return send(res, 502, { error: 'Tệp Notion đang trống.' });
    if (bytes.length > maxBytes) {
      return send(res, 413, { error: downloadRequested ? 'Tệp vượt quá giới hạn tải an toàn 50 MB.' : 'Ảnh vượt quá giới hạn tải an toàn 25 MB.' });
    }

    res.statusCode = 200;
    res.setHeader('content-type', mimeType);
    res.setHeader('content-length', String(bytes.length));
    res.setHeader('cache-control', downloadRequested ? 'private, no-store, max-age=0' : 'private, max-age=300');
    const safeName = safeDownloadFilename(file.name);
    const fallbackName = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '_');
    res.setHeader('content-disposition', (downloadRequested ? 'attachment' : 'inline') + '; filename="' + fallbackName + '"; filename*=UTF-8\'\'' + encodeURIComponent(safeName));
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('vary', 'Authorization');
    res.end(bytes);
  } catch (error) {
    return send(res, 502, { error: 'Không thể tải ảnh từ Notion lúc này. Vui lòng thử lại.' });
  }
};

module.exports._test = {
  isAllowedNotionFileUrl, isAllowedMaterialPreviewUrl, isSafePublicImageUrl, canReadMaterial,
  getNotionAttachment, getNotionImageFile, getMaterialImageSource, imageMimeType,
  attachmentMimeType, safeDownloadFilename, MAX_IMAGE_BYTES, MAX_ATTACHMENT_BYTES, DEFAULT_DATA_SOURCE_ID
};
