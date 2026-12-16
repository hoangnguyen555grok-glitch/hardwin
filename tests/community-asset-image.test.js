'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeNotionPageId, selectCommunityImageFile, proxyImageBytes, safePublicHttpsUrl } = require('../api/community-assets/image')._test;

const dataSourceId = '421d38d6-eafa-8116-8ec2-000bff1b1ed1';
const notionFileUrl = 'https://prod-files-secure.s3.us-west-2.amazonaws.com/asset.jpeg?signature=temporary';
const previewUrl = 'https://hoathinhgau.com/cdn/images/material/cover-material/cover.jpg';

function page({ status = 'Đã duyệt', license = 'Miễn phí', fileUrl = notionFileUrl, preview = null, type = 'Hình ảnh' } = {}) {
  return {
    id: '12345678-1234-1234-1234-123456789abc',
    parent: { data_source_id: dataSourceId },
    properties: {
      'Vật liệu': { title: [{ plain_text: 'Test image' }] },
      'Loại': { select: { name: type } },
      'Trạng thái': { status: { name: status } },
      'Giấy phép': { select: { name: license } },
      'Người tạo': { rich_text: [] },
      'Tệp Notion': { files: fileUrl && fileUrl.includes('prod-files-secure.s3') ? [{ name: 'asset.jpeg', type: 'file', file: { url: fileUrl } }] : [] },
      'Link tệp gốc': { url: fileUrl && !fileUrl.includes('prod-files-secure.s3') ? fileUrl : null },
      'Link xem trước': { url: preview }
    }
  };
}

test('normalizes Notion page IDs from community catalog IDs', () => {
  assert.equal(normalizeNotionPageId('12345678123412341234123456789abc'), '12345678-1234-1234-1234-123456789abc');
  assert.equal(normalizeNotionPageId('not-an-id'), null);
  assert.equal(normalizeNotionPageId('https://example.com'), null);
});

test('only approved, publicly licensed image files can be proxied as editor originals', () => {
  assert.equal(selectCommunityImageFile(page())?.source, 'notion');
  assert.equal(selectCommunityImageFile(page({ status: 'Mới' })), null);
  assert.equal(selectCommunityImageFile(page({ license: 'Chưa rõ' })), null);
  assert.equal(selectCommunityImageFile(page({ type: 'Âm thanh' })), null);
  assert.equal(selectCommunityImageFile(page({ fileUrl: 'https://example.com/asset.jpeg' }))?.source, 'external');
});

test('preview-only requests accept public HTTPS covers and reject unsafe hosts', () => {
  assert.equal(selectCommunityImageFile(page({ status: 'Mới', fileUrl: 'https://cdn.example.com/original.fla', preview: previewUrl }), true)?.source, 'preview');
  assert.equal(selectCommunityImageFile(page({ status: 'Mới', fileUrl: null, preview: 'https://example.com/cover.jpg' }), true)?.source, 'preview');
  assert.equal(selectCommunityImageFile(page({ status: 'Mới', fileUrl: null, preview: 'https://127.0.0.1/cover.jpg' }), true), null);
  assert.equal(selectCommunityImageFile(page({ status: 'Mới', fileUrl: 'https://cdn.example.com/original.fla' }), true), null);
});


test('community image proxy rejects redirects to private and non-HTTPS destinations', async () => {
  assert.equal(safePublicHttpsUrl('https://example.com/image.png'), 'https://example.com/image.png');
  assert.equal(safePublicHttpsUrl('http://example.com/image.png'), null);
  assert.equal(safePublicHttpsUrl('https://127.0.0.1/image.png'), null);
  assert.equal(safePublicHttpsUrl('https://localhost/image.png'), null);
  assert.equal(safePublicHttpsUrl('https://example.com:8443/image.png'), null);

  const originalFetch = global.fetch;
  let requests = 0;
  global.fetch = async () => {
    requests++;
    return {
      status: 302,
      headers: { get: name => name.toLowerCase() === 'location' ? 'https://127.0.0.1/private.png' : null }
    };
  };
  const response = {
    statusCode: 0, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; }
  };
  try {
    await proxyImageBytes({ name: 'image.png', url: 'https://example.com/image.png' }, response);
    assert.equal(response.statusCode, 400);
    assert.equal(requests, 1, 'must reject the private redirect before making a second request');
  } finally {
    global.fetch = originalFetch;
  }
});
