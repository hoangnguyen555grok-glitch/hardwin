'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { notionConfig, toCommunityAsset, safePublicUrl, isImageUrl, isPrivateOrReservedHost, PUBLIC_LICENSES, NOTION_VERSION } = require('../api/community-assets')._test;

function notionPage(overrides = {}) {
  return {
    id: '421d38d6-eafa-811f-841b-d240d85dfd95',
    properties: {
      'Vật liệu': { title: [{ plain_text: 'NV02 – Tướng nhà Đường' }] },
      'Loại': { select: { name: 'Hình ảnh' } },
      'Vai trò': { multi_select: [{ name: 'Nhân vật' }] },
      'Trạng thái': { status: { name: 'Đã duyệt' } },
      'Giấy phép': { select: { name: 'Tự tạo' } },
      'Người tạo': { rich_text: [{ plain_text: 'Dola AI' }] },
      'Tệp Notion': { files: [{
        name: 'nhan_vat_2_tuong_dai_duong.jpeg',
        type: 'file',
        file: { url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/geed/image.jpeg?sig=fresh' }
      }] },
      'Ghi chú': { rich_text: [{ plain_text: 'Nhân vật AI tạo bằng Dola AI.' }] },
      'Từ khóa': { multi_select: [{ name: 'AI' }, { name: 'Geed' }] }
    },
    ...overrides
  };
}

test('community Notion endpoint uses the configured private token and data source', () => {
  assert.equal(notionConfig({ GEED_NOTION_API_TOKEN: 'secret' }).dataSourceId, '421d38d6-eafa-8116-8ec2-000bff1b1ed1');
  assert.equal(notionConfig({ GEED_NOTION_API_TOKEN: '', GEED_NOTION_DATA_SOURCE_ID: '421d38d6-eafa-8116-8ec2-000bff1b1ed1' }), null);
  assert.equal(NOTION_VERSION, '2026-03-11');
});

test('approved files enter the editor and pending public-license assets show source previews safely', () => {
  const asset = toCommunityAsset(notionPage());
  assert.equal(asset.title, 'NV02 – Tướng nhà Đường');
  assert.equal(asset.category, 'characters');
  assert.equal(asset.mediaType, 'image');
  assert.equal(asset.status, 'published');
  assert.equal(asset.supportsEditor, true);
  assert.equal(asset.author, 'Dola AI');
  assert.equal(asset.license, 'Tự tạo');
  assert.match(asset.url, /^https:\/\//);
  assert.equal(asset.id, '421d38d6eafa811f841bd240d85dfd95');

  const pendingFree = notionPage({ properties: {
    ...notionPage().properties,
    'Vật liệu': { title: [{ plain_text: 'Hiệu ứng lửa FLA' }] },
    'Loại': { select: { name: 'Khác' } },
    'Vai trò': { multi_select: [{ name: 'Hiệu ứng' }] },
    'Trạng thái': { status: { name: 'Mới' } },
    'Giấy phép': { select: { name: 'Miễn phí' } },
    'Tệp Notion': { files: [] },
    'Nguồn': { url: 'https://assets.example.com/source/fire-effect' },
    'Link xem trước': { url: 'https://assets.example.com/previews/fire-effect.jpg' },
    'Link tệp gốc': { url: 'https://assets.example.com/download-gate/fire-effect' }
  } });
  const previewAsset = toCommunityAsset(pendingFree);
  assert.equal(previewAsset.category, 'effects');
  assert.equal(previewAsset.mediaType, 'image');
  assert.equal(previewAsset.url, 'https://assets.example.com/source/fire-effect');
  assert.equal(previewAsset.thumbnailUrl, 'https://assets.example.com/previews/fire-effect.jpg');
  assert.equal(previewAsset.supportsEditor, false);
  assert.equal(previewAsset.license, 'Miễn phí · xem tại nguồn');

  const unclearLicense = notionPage({ properties: {
    ...notionPage().properties,
    'Giấy phép': { select: { name: 'Chưa rõ' } },
    'Trạng thái': { status: { name: 'Mới' } }
  } });
  const restrictedAsset = toCommunityAsset(unclearLicense);
  assert.equal(restrictedAsset.metadataOnly, true);
  assert.equal(restrictedAsset.url, null);
  assert.equal(restrictedAsset.thumbnailUrl, null);
  assert.equal(restrictedAsset.supportsEditor, false);

  const noFile = notionPage({ properties: {
    ...notionPage().properties,
    'Tệp Notion': { files: [] },
    'Nguồn': { url: null },
    'Link xem trước': { url: null },
    'Link tệp gốc': { url: null }
  } });
  assert.equal(toCommunityAsset(noFile), null);

  const privateDraft = notionPage({ properties: {
    ...notionPage().properties,
    'Người tạo': { rich_text: [{ plain_text: '12345678-1234-1234-1234-123456789abc' }] },
    'Trạng thái': { status: { name: 'Mới' } },
    'Giấy phép': { select: { name: 'Miễn phí' } }
  } });
  assert.equal(toCommunityAsset(privateDraft), null);
  assert.ok(PUBLIC_LICENSES.has('Được cấp phép'));
});


test('public media URLs reject private and reserved network addresses', () => {
  for (const host of ['localhost', 'worker.local', '10.1.2.3', '127.0.0.1', '192.168.1.2',
    '169.254.1.2', '172.16.0.1', '172.31.255.255', '100.64.0.1', '198.18.0.1', '224.0.0.1', '[::1]']) {
    assert.equal(isPrivateOrReservedHost(host), true, 'expected private host rejection: '+host);
    assert.equal(safePublicUrl('https://'+host+'/asset.png'), null);
  }
  assert.equal(safePublicUrl('https://cdn.example.com/asset.png'), 'https://cdn.example.com/asset.png');
  assert.equal(safePublicUrl('http://cdn.example.com/asset.png'), null);
  assert.equal(safePublicUrl('https://user:pass@cdn.example.com/asset.png'), null);
});

test('image cover URLs are identified by their path extension, ignoring query strings', () => {
  assert.equal(isImageUrl('https://cdn.example.com/cover.jpg?signature=abc'), true);
  assert.equal(isImageUrl('https://cdn.example.com/cover.gif'), true);
  assert.equal(isImageUrl('https://cdn.example.com/download.fla'), false);
});
