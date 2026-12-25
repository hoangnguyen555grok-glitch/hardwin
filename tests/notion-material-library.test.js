'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMaterialPage, normalizeMaterial, MATERIAL_TYPES } = require('../lib/notion-materials');
const { notionConfig, materialVisibleToUser, readNotionCursor, extractMetaImageUrls, isMetaAiShareUrl, extractMetaSharedImageUrls, DEFAULT_DATA_SOURCE_ID, NOTION_VERSION } = require('../api/materials')._test;

test('Notion materials use the created data source and current API version', () => {
  assert.equal(notionConfig({ GEED_NOTION_API_TOKEN: 'secret' }).dataSourceId, DEFAULT_DATA_SOURCE_ID);
  assert.equal(notionConfig({ GEED_NOTION_API_TOKEN: 'secret', GEED_NOTION_DATA_SOURCE_ID: 'invalid' }), null);
  assert.equal(NOTION_VERSION, '2026-03-11');
});

test('private library shows shared/imported creator labels but hides another account UUID', () => {
  const userId = '12345678-1234-1234-1234-123456789abc';
  const pageWithCreator = creator => ({
    properties: { 'Người tạo': { rich_text: creator ? [{ plain_text: creator }] : [] } }
  });
  assert.equal(materialVisibleToUser(pageWithCreator(userId), userId), true);
  assert.equal(materialVisibleToUser(pageWithCreator('Dola AI'), userId), true);
  assert.equal(materialVisibleToUser(pageWithCreator('Runway'), userId), true);
  assert.equal(materialVisibleToUser(pageWithCreator(''), userId), true);
  assert.equal(materialVisibleToUser(pageWithCreator('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), userId), false);
  assert.equal(materialVisibleToUser(pageWithCreator(userId), ''), false);
});

test('material pages keep metadata and owner identity in Notion without storing binary files in GitHub or R2', () => {
  const userId = '12345678-1234-1234-1234-123456789abc';
  const page = buildMaterialPage({
    name: 'Forest ambience', type: 'Âm thanh', roles: ['Âm thanh nền', 'not-allowed'],
    license: 'Tự tạo', tags: ['Geed', 'Audio', 'bad'],
    format: 'WAV', sizeMb: 2.4, durationSeconds: 5,
    sourceUrl: 'https://example.com/source', note: 'Soft ambience'
  }, userId);
  assert.equal(page.properties['Vật liệu'].title[0].text.content, 'Forest ambience');
  assert.equal(page.properties['Loại'].select.name, 'Âm thanh');
  assert.deepEqual(page.properties['Vai trò'].multi_select.map(v => v.name), ['Âm thanh nền']);
  assert.equal(page.properties['Lưu trữ'].select.name, 'External');
  assert.equal(page.properties['Người tạo'].rich_text[0].text.content, userId);
  assert.equal(page.properties['Dung lượng MB'].number, 2.4);
  assert.deepEqual(page.properties['Từ khóa'].multi_select.map(v => v.name), ['Geed', 'Audio']);
  assert.equal(Object.hasOwn(page.properties, 'R2 Object key'), false);
  assert.equal(Object.hasOwn(page.properties, 'Tệp Notion'), false);
});

test('external material links must be HTTPS and are marked as external', () => {
  const page = buildMaterialPage({
    name: 'Reference', type: 'Video', fileUrl: 'https://cdn.example.com/a.mp4',
    sourceUrl: 'https://example.com/source'
  }, '12345678-1234-1234-1234-123456789abc');
  assert.equal(page.properties['Link tệp gốc'].url, 'https://cdn.example.com/a.mp4');
  assert.equal(page.properties['Nguồn'].url, 'https://example.com/source');
  assert.equal(page.properties['Lưu trữ'].select.name, 'External');
  assert.throws(() => buildMaterialPage({ name: 'Unsafe', fileUrl: 'http://example.com/a' }, '12345678-1234-1234-1234-123456789abc'), /HTTPS/);
});

test('material response reads a Notion-hosted file and its time-limited URL', () => {
  const result = normalizeMaterial({
    id: 'page-1', url: 'https://notion.so/page-1', created_time: '2026-11-23T10:00:00Z',
    properties: {
      'Vật liệu': { title: [{ plain_text: 'Skyline' }] },
      'Loại': { select: { name: 'Hình ảnh' } },
      'Vai trò': { multi_select: [{ name: 'Bối cảnh' }] },
      'Trạng thái': { status: { name: 'Mới' } },
      'Giấy phép': { select: { name: 'Được cấp phép' } },
      'Link xem trước': { url: 'https://cdn.example.com/old-expiring-preview.png?signature=expired' },
      'Link tệp gốc': { url: 'https://cdn.example.com/old-expiring-original.png?signature=expired' },
      'Tệp Notion': { files: [{
        name: 'skyline.png',
        type: 'file',
        file: { url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/file.png?signature=fresh', expiry_time: '2026-11-23T11:00:00Z' }
      }] },
      'Dung lượng MB': { number: 1.5 }
    }
  });
  assert.equal(result.name, 'Skyline');
  assert.equal(result.type, 'Hình ảnh');
  assert.equal(result.sizeMb, 1.5);
  assert.equal(result.previewUrl, 'https://prod-files-secure.s3.us-west-2.amazonaws.com/file.png?signature=fresh');
  assert.equal(result.fileUrl, result.previewUrl);
  assert.equal(result.notionFileName, 'skyline.png');
  assert.equal(result.notionFileExpiresAt, '2026-11-23T11:00:00Z');
  assert.equal(result.storage, 'Notion');
  assert.ok(MATERIAL_TYPES.includes(result.type));
});

test('a Notion Files property is durable only when it contains a Notion-hosted file block', () => {
  const result = normalizeMaterial({
    properties: {
      'Vật liệu': { title: [{ plain_text: 'External attachment' }] },
      'Lưu trữ': { select: { name: 'Notion' } },
      'Link xem trước': { url: 'https://cdn.example.com/preview.png' },
      'Tệp Notion': { files: [{
        name: 'remote.png',
        type: 'external',
        external: { url: 'https://cdn.example.com/remote.png' }
      }] }
    }
  });
  assert.equal(result.storage, 'External');
  assert.equal(result.notionFileName, null);
  assert.equal(result.previewUrl, 'https://cdn.example.com/preview.png');
});

test('Meta share URL saved only in Nguồn is promoted to preview without creating a file attachment', () => {
  const shareUrl = 'https://www.meta.ai/share/m/hysJhzHVvl';
  const normalized = normalizeMaterial({
    properties: {
      'Vật liệu': { title: [{ plain_text: 'Meta artwork' }] },
      'Loại': { select: { name: 'Khác' } },
      'Nguồn': { url: shareUrl },
      'Link xem trước': { url: null },
      'Link tệp gốc': { url: null },
      'Tệp Notion': { files: [] }
    }
  });
  assert.equal(normalized.sourceUrl, shareUrl);
  assert.equal(normalized.previewUrl, shareUrl);
  assert.equal(normalized.fileUrl, null);
  assert.equal(normalized.storage, 'External');
  const ordinarySource = normalizeMaterial({
    properties: {
      'Vật liệu': { title: [{ plain_text: 'Article reference' }] },
      'Nguồn': { url: 'https://example.com/article' }
    }
  });
  assert.equal(ordinarySource.previewUrl, null);
});

test('a link-only material is never marked as backed up in Notion', () => {
  const page = buildMaterialPage({ name: 'Pending image', sourceUrl: 'https://example.com/page' }, '12345678-1234-1234-1234-123456789abc');
  assert.equal(page.properties['Lưu trữ'].select.name, 'External');
  const normalized = normalizeMaterial({
    properties: {
      'Vật liệu': { title: [{ plain_text: 'Missing attachment' }] },
      'Lưu trữ': { select: { name: 'Notion' } }
    }
  });
  assert.equal(normalized.storage, 'External');
});

test('webpage image metadata accepts Open Graph and Twitter images and resolves relative URLs', () => {
  const html = '<html><head><meta property="og:image" content="/assets/share.png?x=1&amp;y=2"><meta name="twitter:image" content="https://cdn.example.com/card.webp"></head></html>';
  assert.deepEqual(extractMetaImageUrls(html, 'https://meta.ai/share/m/example'), [
    'https://meta.ai/assets/share.png?x=1&y=2',
    'https://cdn.example.com/card.webp'
  ]);
});

test('webpage image metadata ignores unsafe and non-HTTPS image URLs', () => {
  const html = '<meta property="og:image" content="http://cdn.example.com/a.png"><meta name="twitter:image" content="https://127.0.0.1/private.png">';
  assert.deepEqual(extractMetaImageUrls(html, 'https://example.com/share'), []);
});

test('Meta AI public share URLs are recognized only on the supported share route', () => {
  assert.equal(isMetaAiShareUrl('https://www.meta.ai/share/m/hysJhzHVvl'), true);
  assert.equal(isMetaAiShareUrl('https://meta.ai/share/m/abc_123'), true);
  assert.equal(isMetaAiShareUrl('https://evil.example/share/m/hysJhzHVvl'), false);
  assert.equal(isMetaAiShareUrl('https://www.meta.ai/'), false);
  assert.equal(isMetaAiShareUrl('http://www.meta.ai/share/m/hysJhzHVvl'), false);
});

test('Meta AI resolver extracts only HTTPS image files hosted on fbcdn', () => {
  const html = '<img src="https://scontent-sea5-1.xx.fbcdn.net/v/t39.105495-0/art.webp?sig=abc&amp;x=1"><img src="https://www.meta.ai/logo.svg"><img src="http://scontent.xx.fbcdn.net/a.png">';
  assert.deepEqual(extractMetaSharedImageUrls(html), [
    'https://scontent-sea5-1.xx.fbcdn.net/v/t39.105495-0/art.webp?sig=abc&x=1'
  ]);
});

test('Meta AI resolver decodes escaped CDN URLs and rejects unrelated hosts', () => {
  const html = String.raw`{"image":"https:\/\/scontent.xx.fbcdn.net\/images\/art.png?sig=one\\u0026x=2","bad":"https://example.com/art.png"}`;
  assert.deepEqual(extractMetaSharedImageUrls(html), [
    'https://scontent.xx.fbcdn.net/images/art.png?sig=one&x=2'
  ]);
});

test('material response supports external files and empty Notion attachments', () => {
  const external = normalizeMaterial({
    properties: {
      'Vật liệu': { title: [{ plain_text: 'External clip' }] },
      'Link tệp gốc': { url: 'https://cdn.example.com/clip.mp4' },
      'Tệp Notion': { files: [] }
    }
  });
  assert.equal(external.fileUrl, 'https://cdn.example.com/clip.mp4');
  assert.equal(external.storage, 'External');
  const empty = normalizeMaterial({ properties: { 'Vật liệu': { title: [{ plain_text: 'No file yet' }] } } });
  assert.equal(empty.fileUrl, null);
  assert.equal(empty.notionFileName, null);
});


test('Notion pagination accepts opaque cursors longer than the old 200-character limit', () => {
  const cursor = 'x'.repeat(2048);
  assert.equal(readNotionCursor(cursor), cursor);
  assert.equal(readNotionCursor(undefined), '');
  assert.equal(readNotionCursor('  '), '');
  assert.throws(() => readNotionCursor('x'.repeat(4097)), /Cursor/);
  assert.throws(() => readNotionCursor(['duplicate', 'cursor']), /Cursor/);
  assert.throws(() => readNotionCursor('bad' + String.fromCharCode(0) + 'cursor'), /Cursor/);
});
