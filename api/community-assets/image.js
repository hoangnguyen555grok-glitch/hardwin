'use strict';

const { notionConfig, toCommunityAsset } = require('./index')._test;
const {
  getMaterialImageSource, getNotionImageFile, imageMimeType,
  MAX_IMAGE_BYTES
} = require('../materials/file')._test;

const NOTION_VERSION = '2026-03-11';

function send(res, status, payload, headers = {}) {
  res.statusCode = status;
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/json; charset=utf-8');
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(payload));
}

function normalizeNotionPageId(value) {
  const compact = String(value || '').replace(/-/g, '');
  if (!/^[a-f0-9]{32}$/i.test(compact)) return null;
  return compact.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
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
  // Prefer the approved original Notion attachment. If the approved asset is
  // hosted on Geed's explicitly allow-listed cover CDN, that image is safe too.
  return getNotionImageFile(page) || getMaterialImageSource(page);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  const id = normalizeNotionPageId(req.query?.id);
  if (!id) return send(res, 400, { error: 'Mã tài nguyên cộng đồng không hợp lệ.' });
  const previewOnly = String(req.query?.preview || '') === '1';
  const notion = notionConfig();
  if (!notion) return send(res, 503, { error: 'Kho cộng đồng chưa kết nối Notion.' });

  try {
    const pageResponse = await fetch('https://api.notion.com/v1/pages/' + id, {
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

    const upstream = await fetch(file.url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(20000)
    });
    if (!upstream.ok) return send(res, 502, { error: 'Máy chủ lưu ảnh không cung cấp được tệp.' });

    const mime = imageMimeType(upstream.headers.get('content-type'), file.name);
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
  } catch (error) {
    return send(res, 502, { error: 'Không thể tải ảnh cộng đồng lúc này. Vui lòng thử lại.' });
  }
};

module.exports._test = { normalizeNotionPageId, selectCommunityImageFile, NOTION_VERSION };
