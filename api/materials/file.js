'use strict';

const { getBearerToken, verifySupabaseUser, readConfig } = require('../../lib/supabase-ai-gateway');
const { getOperatorUser } = require('../../lib/operator-access');
const { plainText } = require('../../lib/notion-materials');

const NOTION_VERSION = '2026-03-11';
const DEFAULT_DATA_SOURCE_ID = '421d38d6-eafa-8116-8ec2-000bff1b1ed1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'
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

function getNotionImageFile(page) {
  const files = page?.properties?.['Tệp Notion']?.files;
  if (!Array.isArray(files)) return null;
  const entry = files.find(file => file && file.type === 'file' && file.file?.url);
  if (!entry || !isAllowedNotionFileUrl(entry.file.url)) return null;
  return { name: String(entry.name || 'material-image'), url: entry.file.url, source: 'notion' };
}

function getMaterialImageSource(page) {
  // URL-only materials are first-class. The image is fetched transiently for
  // editing and streamed to the browser; it is never persisted as an asset.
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
  return getNotionImageFile(page);
}

function imageMimeType(contentType, fileName) {
  const supplied = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (IMAGE_MIME_TYPES.has(supplied)) return supplied;
  if (supplied && supplied !== 'application/octet-stream') return null;
  const extension = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  return IMAGE_EXTENSION_TYPES[extension] || null;
}

function sniffImageMimeType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  const signature = bytes.subarray(0, 6).toString('ascii');
  if (signature === 'GIF87a' || signature === 'GIF89a') return 'image/gif';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  if (bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brands = bytes.subarray(8, Math.min(bytes.length, 32)).toString('ascii');
    if (brands.includes('avif') || brands.includes('avis')) return 'image/avif';
  }
  return null;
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

    const file = getMaterialImageSource(page);
    if (!file) return send(res, 404, { error: 'Vật liệu chưa có ảnh xem trước hoặc tệp ảnh được hỗ trợ.' });

    let upstreamUrl = file.url;
    let upstream;
    for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
      if (!isSafePublicImageUrl(upstreamUrl)) return send(res, 400, { error: 'Đường dẫn ảnh không phải HTTPS công khai an toàn.' });
      upstream = await fetch(upstreamUrl, {
        method: 'GET', redirect: 'manual',
        headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8' },
        signal: AbortSignal.timeout(20000)
      });
      if (![301, 302, 303, 307, 308].includes(upstream.status)) break;
      const location = upstream.headers.get('location');
      if (!location || redirectCount === 3) return send(res, 502, { error: 'Nguồn ảnh chuyển hướng quá nhiều lần hoặc thiếu địa chỉ đích.' });
      upstreamUrl = new URL(location, upstreamUrl).href;
    }
    if (!upstream?.ok) return send(res, 502, { error: 'Nguồn ảnh xem trước hoặc Notion không cung cấp được ảnh.' });

    const length = Number(upstream.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_IMAGE_BYTES) {
      return send(res, 413, { error: 'Ảnh vượt quá giới hạn tải an toàn 25 MB.' });
    }

    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (!bytes.length) return send(res, 502, { error: 'Tệp ảnh Notion đang trống.' });
    if (bytes.length > MAX_IMAGE_BYTES) {
      return send(res, 413, { error: 'Ảnh vượt quá giới hạn tải an toàn 25 MB.' });
    }
    // Some CDN links have no extension and report application/octet-stream.
    // Accept only bytes whose signature identifies a supported image format.
    const mimeType = imageMimeType(upstream.headers.get('content-type'), file.name) || sniffImageMimeType(bytes);
    if (!mimeType) return send(res, 415, { error: 'Đường dẫn xem trước/tải xuống không trả về dữ liệu ảnh được hỗ trợ.' });

    res.statusCode = 200;
    res.setHeader('content-type', mimeType);
    res.setHeader('content-length', String(bytes.length));
    res.setHeader('cache-control', 'private, no-store, max-age=0');
    res.setHeader('content-disposition', 'inline; filename="geed-material-image"');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('vary', 'Authorization');
    res.end(bytes);
  } catch (error) {
    return send(res, 502, { error: 'Không thể tải ảnh từ Notion lúc này. Vui lòng thử lại.' });
  }
};

module.exports._test = {
  isAllowedNotionFileUrl, isAllowedMaterialPreviewUrl, isSafePublicImageUrl, canReadMaterial,
  getNotionImageFile, getMaterialImageSource, imageMimeType, sniffImageMimeType,
  MAX_IMAGE_BYTES, DEFAULT_DATA_SOURCE_ID
};
