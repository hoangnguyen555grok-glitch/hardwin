'use strict';

const fs = require('fs');
const path = require('path');

const { notionConfig, toCommunityAsset } = require('./index')._test;
const {
  getMaterialImageSource, getNotionImageFile, imageMimeType,
  MAX_IMAGE_BYTES
} = require('../materials/file')._test;

const NOTION_VERSION = '2026-03-11';
const NOTION_ID_RE = /^[a-f0-9]{32}$/i;
const STATIC_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const UA = 'GeedHardwin/1.0 (+https://geed-hardwin.vercel.app; community-image-proxy)';

function send(res, status, payload, headers = {}) {
  res.statusCode = status;
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/json; charset=utf-8');
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(payload));
}

function normalizeNotionPageId(value) {
  const compact = String(value || '').replace(/-/g, '');
  if (!NOTION_ID_RE.test(compact)) return null;
  return compact.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function isPrivateOrReservedHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.invalid')) return true;
  if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) return true;
  const octetsText = host.split('.');
  const isIpv4 = octetsText.length === 4 && octetsText.every(part =>
    part.length > 0 && part.length <= 3 &&
    Array.from(part).every(character => character >= '0' && character <= '9')
  );
  if (!isIpv4) return false;
  const octets = octetsText.map(Number);
  if (octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19));
}

function safePublicHttpsUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || url.hash || isPrivateOrReservedHost(url.hostname)) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function selectCommunityImageFile(page, previewOnly = false) {
  const asset = toCommunityAsset(page);
  if (!asset || asset.mediaType !== 'image') return null;
  if (previewOnly) {
    if (!asset.thumbnailUrl) return null;
    const file = getMaterialImageSource(page);
    return file?.source === 'preview' ? file : null;
  }
  if (asset.supportsEditor !== true) return null;
  return getNotionImageFile(page) || getMaterialImageSource(page);
}

function loadStaticCatalog() {
  const candidates = [
    path.join(process.cwd(), 'assets', 'community-library.json'),
    path.join(__dirname, '..', '..', 'assets', 'community-library.json')
  ];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data && Array.isArray(data.assets)) return data.assets;
    } catch {
      // try next path
    }
  }
  return [];
}

function selectStaticImageSource(assetId, previewOnly = false) {
  if (!STATIC_ID_RE.test(assetId) || NOTION_ID_RE.test(assetId.replace(/-/g, ''))) return null;
  const assets = loadStaticCatalog();
  const asset = assets.find(item => item && item.id === assetId && item.status === 'published');
  if (!asset || asset.mediaType !== 'image' || asset.metadataOnly === true) return null;
  if (previewOnly) {
    const thumb = safePublicHttpsUrl(asset.thumbnailUrl);
    if (!thumb) return null;
    return { name: String(asset.title || assetId), url: thumb, source: 'static-preview' };
  }
  if (asset.supportsEditor !== true) return null;
  const url = safePublicHttpsUrl(asset.url) || safePublicHttpsUrl(asset.thumbnailUrl);
  if (!url) return null;
  return { name: String(asset.title || assetId), url, source: 'static' };
}

async function proxyImageBytes(file, res) {
  let upstreamUrl = file.url;
  let upstream;
  for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
    if (!safePublicHttpsUrl(upstreamUrl)) {
      return send(res, 400, { error: 'Đường dẫn ảnh chuyển hướng không phải HTTPS công khai an toàn.' });
    }
    upstream = await fetch(upstreamUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': UA,
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
      },
      signal: AbortSignal.timeout(20000)
    });
    if (![301, 302, 303, 307, 308].includes(upstream.status)) break;
    const location = upstream.headers.get('location');
    if (!location || redirectCount === 3) {
      return send(res, 502, { error: 'Nguồn ảnh chuyển hướng quá nhiều lần hoặc thiếu địa chỉ đích.' });
    }
    try { upstreamUrl = new URL(location, upstreamUrl).href; }
    catch { return send(res, 502, { error: 'Nguồn ảnh có địa chỉ chuyển hướng không hợp lệ.' }); }
  }
  if (!upstream?.ok) return send(res, 502, { error: 'Máy chủ lưu ảnh không cung cấp được tệp.' });

  const mime = imageMimeType(upstream.headers.get('content-type'), file.name || file.url);
  if (!mime) return send(res, 415, { error: 'Định dạng ảnh này chưa được hỗ trợ trong Edit.' });
  const length = Number(upstream.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_IMAGE_BYTES) {
    return send(res, 413, { error: 'Ảnh vượt quá giới hạn tải an toàn 25 MB.' });
  }

  const bytes = Buffer.from(await upstream.arrayBuffer());
  if (!bytes.length) return send(res, 502, { error: 'Tệp ảnh đang trống.' });
  if (bytes.length > MAX_IMAGE_BYTES) return send(res, 413, { error: 'Ảnh vượt quá giới hạn tải an toàn 25 MB.' });

  res.statusCode = 200;
  res.setHeader('content-type', mime);
  res.setHeader('content-length', String(bytes.length));
  res.setHeader('cache-control', 'public, max-age=60, stale-while-revalidate=30');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-disposition', 'inline; filename="geed-community-image"');
  res.end(bytes);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  const rawId = String(req.query?.id || '').trim();
  const previewOnly = String(req.query?.preview || '') === '1';
  const notionId = normalizeNotionPageId(rawId);

  // 1) Static catalog assets (Sheet → GitHub JSON)
  if (!notionId) {
    const staticFile = selectStaticImageSource(rawId, previewOnly);
    if (!staticFile) {
      return send(res, 404, {
        error: previewOnly
          ? 'Không tìm thấy ảnh xem trước trong catalog tĩnh.'
          : 'Không tìm thấy vật liệu đã duyệt trong catalog tĩnh, hoặc chưa bật Đưa lên sân khấu.'
      });
    }
    try {
      return await proxyImageBytes(staticFile, res);
    } catch {
      return send(res, 502, { error: 'Không thể tải ảnh catalog tĩnh lúc này. Vui lòng thử lại.' });
    }
  }

  // 2) Notion-backed community assets
  const notion = notionConfig();
  if (!notion) return send(res, 503, { error: 'Kho cộng đồng chưa kết nối Notion.' });

  try {
    const pageResponse = await fetch('https://api.notion.com/v1/pages/' + notionId, {
      headers: { authorization: 'Bearer ' + notion.token, 'notion-version': NOTION_VERSION },
      signal: AbortSignal.timeout(12000)
    });
    if (!pageResponse.ok) {
      return send(res, pageResponse.status === 404 ? 404 : 502, {
        error: pageResponse.status === 404
          ? 'Không tìm thấy ảnh trong kho cộng đồng.'
          : 'Không thể xác minh tài nguyên cộng đồng lúc này.'
      });
    }

    const page = await pageResponse.json();
    if (String(page?.parent?.data_source_id || '') !== notion.dataSourceId) {
      return send(res, 404, { error: 'Tài nguyên không thuộc kho cộng đồng.' });
    }
    const file = selectCommunityImageFile(page, previewOnly);
    if (!file) {
      return send(res, 403, {
        error: previewOnly
          ? 'Ảnh xem trước này không được phép tải vào Edit.'
          : 'Tài nguyên chưa được duyệt hoặc chưa có tệp ảnh được phép sử dụng.'
      });
    }

    return await proxyImageBytes(file, res);
  } catch (error) {
    return send(res, 502, { error: 'Không thể tải ảnh cộng đồng lúc này. Vui lòng thử lại.' });
  }
};

module.exports._test = {
  normalizeNotionPageId, selectCommunityImageFile, selectStaticImageSource,
  safePublicHttpsUrl, proxyImageBytes, NOTION_VERSION
};
