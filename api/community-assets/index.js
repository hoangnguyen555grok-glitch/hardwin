'use strict';

const { normalizeMaterial, plainText } = require('../../lib/notion-materials');

const DEFAULT_DATA_SOURCE_ID = '421d38d6-eafa-8116-8ec2-000bff1b1ed1';
const NOTION_VERSION = '2026-03-11';
const PUBLIC_LICENSES = new Set(['Tự tạo', 'Được cấp phép', 'Miễn phí']);
const CATEGORY_BY_ROLE = Object.freeze({
  'Bối cảnh': 'backgrounds',
  'Nhân vật': 'characters',
  'Đạo cụ': 'props',
  'Chuyển cảnh': 'effects',
  'Âm thanh nền': 'audio',
  'Hiệu ứng': 'effects',
  'Tiêu đề': 'fonts'
});

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store, max-age=0');
  res.setHeader('vary', 'Accept');
  res.end(JSON.stringify(payload));
}

function notionConfig(env = process.env) {
  const token = String(env.GEED_NOTION_API_TOKEN || '').trim();
  const dataSourceId = String(env.GEED_NOTION_DATA_SOURCE_ID || DEFAULT_DATA_SOURCE_ID).trim();
  if (!token || !/^[a-f0-9-]{32,36}$/i.test(dataSourceId)) return null;
  return { token, dataSourceId };
}

async function notionRequest(config, path, body) {
  const response = await fetch('https://api.notion.com/v1' + path, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + config.token,
      'notion-version': NOTION_VERSION,
      'content-type': 'application/json'
    },
    body: JSON.stringify(body),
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

function isPrivateOrReservedHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test')) return true;

  // Reject IPv6 literals rather than risk accepting loopback or local-only ranges.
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

function safePublicUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password ||
        isPrivateOrReservedHost(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function isImageUrl(raw) {
  if (!raw) return false;
  try {
    const pathname = new URL(raw).pathname.toLowerCase();
    return ['.avif', '.bmp', '.gif', '.jpg', '.jpeg', '.png', '.svg', '.webp']
      .some(extension => pathname.endsWith(extension));
  } catch {
    return false;
  }
}

function toCommunityAsset(page) {
  const properties = page?.properties || {};
  const status = properties['Trạng thái']?.status?.name || '';
  const license = properties['Giấy phép']?.select?.name || '';
  const hasPublicLicense = PUBLIC_LICENSES.has(license);
  const approved = status === 'Đã duyệt';
  const material = normalizeMaterial(page);
  if (!material.name) return null;

  const creator = plainText(properties['Người tạo']).trim();
  const creatorIsAccountId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(creator);
  // Private account-owned drafts must never become public just because their row shares the catalog.
  if (creatorIsAccountId && !(approved && hasPublicLicense)) return null;

  const originalFileUrl = approved && hasPublicLicense ? safePublicUrl(material.fileUrl) : null;
  const sourceUrl = hasPublicLicense ? safePublicUrl(material.sourceUrl) : null;
  // External cover images are public previews. A pending Notion attachment remains private until approved.
  const previewUrl = hasPublicLicense && (approved || material.storage === 'External')
    ? safePublicUrl(material.previewUrl)
    : null;
  const metadataOnly = !hasPublicLicense;

  let mediaType = material.type === 'Video' ? 'video'
    : material.type === 'Font' ? 'font'
    : ['Âm thanh', 'Giọng đọc', 'Nhạc', 'Hiệu ứng âm thanh'].includes(material.type) ? 'audio'
    : ['Hình ảnh', 'Texture', 'Mô hình 3D', 'Preset'].includes(material.type) ? 'image'
    : null;
  // Many Adobe Animate/MOHO source projects are recorded as "Khác" but have a real public cover image.
  if (!mediaType && isImageUrl(previewUrl)) mediaType = 'image';
  if (!mediaType) mediaType = 'image';

  const roles = Array.isArray(material.roles) ? material.roles : [];
  const category = roles.map(role => CATEGORY_BY_ROLE[role]).find(Boolean)
    || (mediaType === 'audio' ? 'audio' : mediaType === 'font' ? 'fonts' : 'props');
  const author = creator && !creatorIsAccountId ? creator : 'Geed Hardwin';
  const id = String(page?.id || '').replace(/[^a-f0-9]/gi, '');
  if (!id) return null;

  // Pending free resources point to their public source page, not to a gated download endpoint.
  const url = metadataOnly
    ? null
    : (approved
      ? (originalFileUrl || sourceUrl || previewUrl)
      : (sourceUrl || previewUrl));
  const thumbnailUrl = metadataOnly
    ? null
    : (previewUrl || (approved && mediaType === 'image' ? originalFileUrl : null));
  if (!url && !thumbnailUrl && !metadataOnly) return null;

  const description = [
    material.note,
    material.format ? 'Định dạng gốc: ' + material.format : '',
    metadataOnly
      ? 'Chỉ hiển thị thông tin; tệp và liên kết gốc đang được giữ riêng đến khi xác minh quyền chia sẻ.'
      : (!approved ? 'Đang mở ảnh xem trước và trang nguồn; chưa bật nhập trực tiếp vào Edit.' : '')
  ].filter(Boolean).join(' ');

  return {
    id,
    title: material.name.slice(0, 120),
    category,
    mediaType,
    url,
    thumbnailUrl,
    description,
    tags: material.tags || [],
    author,
    license: metadataOnly ? 'Chưa xác minh quyền' : (!approved ? license + ' · xem tại nguồn' : license),
    attribution: author,
    supportsEditor: approved && hasPublicLicense && !!originalFileUrl && ['image', 'audio'].includes(mediaType),
    metadataOnly,
    useSourceAsPreview: approved && mediaType === 'image' && !thumbnailUrl,
    status: 'published'
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return send(res, 405, { error: 'Method not allowed.' });
  }
  const notion = notionConfig();
  if (!notion) return send(res, 503, {
    error: 'Geed community library is not connected to Notion.',
    code: 'NOTION_NOT_CONFIGURED',
    assets: []
  });

  try {
    const assets = [];
    let cursor = null;
    let pagesRead = 0;
    do {
      const body = {
        page_size: 100,
        sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }]
      };
      if (cursor) body.start_cursor = cursor;
      const result = await notionRequest(
        notion,
        '/data_sources/' + notion.dataSourceId + '/query',
        body
      );
      for (const page of result.results || []) {
        const asset = toCommunityAsset(page);
        if (asset) assets.push(asset);
      }
      cursor = result.has_more ? result.next_cursor : null;
      pagesRead += 1;
    } while (cursor && pagesRead < 5);

    return send(res, 200, {
      assets: assets.slice(0, 500),
      updatedAt: new Date().toISOString(),
      source: 'notion',
      truncated: Boolean(cursor)
    });
  } catch (error) {
    const accessDenied = error?.status === 401 || error?.status === 403 || error?.notionCode === 'object_not_found';
    return send(res, 502, {
      error: accessDenied
        ? 'Notion has not granted Geed access to the material database.'
        : 'Could not load the Notion community library right now.',
      code: accessDenied ? 'NOTION_ACCESS_NOT_GRANTED' : 'NOTION_API_UNAVAILABLE',
      assets: []
    });
  }
};

module.exports._test = { notionConfig, toCommunityAsset, safePublicUrl, isImageUrl, isPrivateOrReservedHost, PUBLIC_LICENSES, NOTION_VERSION };
