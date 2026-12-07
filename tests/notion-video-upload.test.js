'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateVideoUpload, buildVideoMaterialPage, CHUNK_BYTES, MAX_VIDEO_BYTES } = require('../lib/notion-video-upload');
const { notionConfig, requestAction, isUuid, NOTION_VERSION, DEFAULT_OWNER_EMAIL, DEFAULT_DATA_SOURCE_ID } = require('../api/materials/video-upload')._test;

test('Notion video upload enforces supported media, safe names, and size bounds', () => {
  assert.deepEqual(validateVideoUpload({ filename: 'episode.mp4', contentType: 'video/mp4', size: 512 }), {
    filename: 'episode.mp4', contentType: 'video/mp4', size: 512, numberOfParts: 1
  });
  assert.throws(() => validateVideoUpload({ filename: 'clip.mov', contentType: 'video/quicktime', size: 1024 }), /MP4 hoặc WebM/);
  assert.throws(() => validateVideoUpload({ filename: '../clip.mp4', contentType: 'video/mp4', size: 1024 }), /Tên tệp/);
  assert.throws(() => validateVideoUpload({ filename: '..\\clip.mp4', contentType: 'video/mp4', size: 1024 }), /Tên tệp/);
  assert.throws(() => validateVideoUpload({ filename: 'clip.mp4', contentType: 'video/mp4', size: 511 }), /512 byte/);
  assert.throws(() => validateVideoUpload({ filename: 'clip.mp4', contentType: 'video/mp4', size: MAX_VIDEO_BYTES + 1 }), /200 MB/);
});

test('Notion video upload splits larger files into 4 MiB parts', () => {
  const file = validateVideoUpload({ filename: 'episode.webm', contentType: 'video/webm', size: CHUNK_BYTES * 2 + 1 });
  assert.equal(file.numberOfParts, 3);
});

test('Notion video row attaches the uploaded file and retains searchable metadata', () => {
  const page = buildVideoMaterialPage({
    fileUploadId: '12345678-1234-1234-1234-123456789abc',
    filename: 'episode-final.mp4', size: 12 * 1024 * 1024,
    contentType: 'video/mp4', userId: '12345678-1234-1234-1234-123456789abc',
    durationSeconds: 118, resolution: '1280 × 720'
  });
  assert.equal(page.parent.data_source_id, '421d38d6-eafa-8116-8ec2-000bff1b1ed1');
  assert.equal(page.properties['Vật liệu'].title[0].text.content, 'episode-final');
  assert.deepEqual(page.properties['Tệp Notion'].files[0], {
    type: 'file_upload',
    file_upload: { id: '12345678-1234-1234-1234-123456789abc' },
    name: 'episode-final.mp4'
  });
  assert.deepEqual(page.properties['Định dạng'].rich_text[0].text.content, 'MP4');
  assert.equal(page.properties['Độ phân giải'].rich_text[0].text.content, '1280 × 720');
  assert.equal(page.properties['Ghi chú'].rich_text[0].text.content, 'Video thành phẩm được lưu theo yêu cầu từ Geed Hardwin.');
  assert.equal(page.properties['Người tạo'].rich_text[0].text.content, '12345678-1234-1234-1234-123456789abc');
  assert.equal(page.properties['Loại'].select.name, 'Video');
  assert.equal(page.properties['Lưu trữ'].select.name, 'Notion');
  assert.equal(page.properties['Dung lượng MB'].number, 12);
  assert.equal(page.properties['Thời lượng giây'].number, 118);
  assert.deepEqual(page.properties['Từ khóa'].multi_select.map(x => x.name), ['Geed', 'Video']);
  assert.throws(() => buildVideoMaterialPage({ fileUploadId: 'bad', filename: 'a.mp4', size: 512, contentType: 'video/mp4', userId: 'u' }), /Mã tệp Notion/);
});

test('upload route exposes owner-only policy and request parsing helpers', () => {
  assert.equal(NOTION_VERSION, '2026-03-11');
  assert.equal(DEFAULT_OWNER_EMAIL, 'hoangnguyen555grok@gmail.com');
  assert.equal(notionConfig({ GEED_NOTION_API_TOKEN: 'secret' }).dataSourceId, DEFAULT_DATA_SOURCE_ID);
  assert.equal(notionConfig({ GEED_NOTION_API_TOKEN: 'secret', GEED_NOTION_DATA_SOURCE_ID: 'invalid' }), null);
  assert.equal(notionConfig({}), null);
  assert.equal(isUuid('12345678-1234-1234-1234-123456789abc'), true);
  assert.equal(isUuid('not-an-id'), false);
  assert.equal(requestAction({ url: '/api/materials/video-upload?action=part&uploadId=abc&partNumber=2&multiPart=1&filename=clip.mp4&contentType=video%2Fmp4' }).partNumber, 2);
  assert.equal(requestAction({ url: '/api/materials/video-upload?action=part&uploadId=abc&partNumber=2&multiPart=1&filename=clip.mp4&contentType=video%2Fmp4' }).multiPart, true);
});
