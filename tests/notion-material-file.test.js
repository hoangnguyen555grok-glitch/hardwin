'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isAllowedNotionFileUrl, isAllowedMaterialPreviewUrl, canReadMaterial,
  getNotionImageFile, getMaterialImageSource, imageMimeType,
  MAX_IMAGE_BYTES, DEFAULT_DATA_SOURCE_ID
} = require('../api/materials/file')._test;

const userId = '12345678-1234-1234-1234-123456789abc';

test('Notion image proxy only accepts signed files from the Notion secure file bucket', () => {
  assert.equal(isAllowedNotionFileUrl('https://prod-files-secure.s3.us-west-2.amazonaws.com/file.jpeg?signature=abc'), true);
  assert.equal(isAllowedNotionFileUrl('https://prod-files-secure.s3.amazonaws.com/file.png?signature=abc'), true);
  assert.equal(isAllowedNotionFileUrl('http://prod-files-secure.s3.us-west-2.amazonaws.com/file.jpeg'), false);
  assert.equal(isAllowedNotionFileUrl('https://example.com/file.jpeg'), false);
  assert.equal(isAllowedNotionFileUrl('https://localhost/file.jpeg'), false);
  assert.equal(isAllowedNotionFileUrl('https://user:pass@prod-files-secure.s3.us-west-2.amazonaws.com/file.jpeg'), false);
  assert.equal(isAllowedNotionFileUrl('https://prod-files-secure.s3.us-west-2.amazonaws.com:8443/file.jpeg'), false);
});

test('Notion image proxy respects private account ownership and shared creator labels', () => {
  const page = (owner, dataSourceId = DEFAULT_DATA_SOURCE_ID) => ({
    parent: { type: 'data_source_id', data_source_id: dataSourceId },
    properties: { 'Người tạo': { rich_text: owner ? [{ plain_text: owner }] : [] } }
  });
  assert.equal(canReadMaterial(page(userId), userId), true);
  assert.equal(canReadMaterial(page('Dola AI'), userId), true);
  assert.equal(canReadMaterial(page(''), userId), true);
  assert.equal(canReadMaterial(page('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), userId), false);
  assert.equal(canReadMaterial(page(userId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), userId), false);
  assert.equal(canReadMaterial({ properties: page('').properties }, userId), false);
});

test('Notion image proxy only returns Notion-hosted file attachments, not arbitrary external URLs', () => {
  const notionPage = {
    properties: {
      'Tệp Notion': { files: [{
        name: 'nv08_lao_tuong.jpeg',
        type: 'file',
        file: { url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/nv08.jpeg?signature=abc' }
      }] }
    }
  };
  assert.equal(getNotionImageFile(notionPage).name, 'nv08_lao_tuong.jpeg');
  assert.equal(getNotionImageFile({ properties: { 'Tệp Notion': { files: [{
    name: 'remote.jpeg', type: 'external', external: { url: 'https://example.com/remote.jpeg' }
  }] } } }), null);
  assert.equal(getNotionImageFile({ properties: { 'Tệp Notion': { files: [{
    name: 'bad.jpeg', type: 'file', file: { url: 'https://example.com/bad.jpeg' }
  }] } } }), null);
});

test('image MIME detection allows common safe raster formats only', () => {
  assert.equal(imageMimeType('image/jpeg; charset=binary', 'asset.jpeg'), 'image/jpeg');
  assert.equal(imageMimeType('application/octet-stream', 'asset.png'), 'image/png');
  assert.equal(imageMimeType('application/octet-stream', 'asset.svg'), null);
  assert.equal(imageMimeType('text/html', 'asset.png'), null);
  assert.equal(imageMimeType('text/html', 'asset.html'), null);
  assert.equal(MAX_IMAGE_BYTES, 25 * 1024 * 1024);
});

test('image proxy accepts public HTTPS image URLs and rejects unsafe local hosts', () => {
  const cover = 'https://hoathinhgau.com/cdn/images/material/cover-material/20250804-1-37cc359b.jpg';
  assert.equal(isAllowedMaterialPreviewUrl(cover), true);
  assert.equal(isAllowedMaterialPreviewUrl('https://www.hoathinhgau.com/cdn/images/material/cover-material/cover.png'), true);
  assert.equal(isAllowedMaterialPreviewUrl('http://hoathinhgau.com/cdn/images/material/cover-material/cover.png'), false);
  assert.equal(isAllowedMaterialPreviewUrl('https://hoathinhgau.com/download-gate/?slug=asset'), false);
  assert.equal(isAllowedMaterialPreviewUrl('https://hoathinhgau.com/cdn/images/other/cover.png'), false);
  assert.equal(isAllowedMaterialPreviewUrl('https://evil.example/cdn/images/material/cover-material/cover.png'), true);
  assert.equal(isAllowedMaterialPreviewUrl('https://hoathinhgau.com.evil.example/cdn/images/material/cover-material/cover.png'), true);
  assert.equal(isAllowedMaterialPreviewUrl('https://127.0.0.1/cover.png'), false);
  assert.equal(isAllowedMaterialPreviewUrl('https://localhost/cover.png'), false);
  assert.equal(isAllowedMaterialPreviewUrl('https://user:pass@hoathinhgau.com/cdn/images/material/cover-material/cover.png'), false);
});

test('material image source selects a public HTTPS preview, then safely falls back to a Notion attachment', () => {
  const cover = 'https://hoathinhgau.com/cdn/images/material/cover-material/20250804-1-37cc359b.jpg';
  assert.deepEqual(getMaterialImageSource({
    properties: { 'Link xem trước': { url: cover } }
  }), { name: '20250804-1-37cc359b.jpg', url: cover, source: 'preview' });

  const notionUrl = 'https://prod-files-secure.s3.us-west-2.amazonaws.com/file.jpeg?signature=abc';
  assert.deepEqual(getMaterialImageSource({
    properties: {
      'Link xem trước': { url: 'http://evil.example/file.png' },
      'Tệp Notion': { files: [{ name: 'nv08_lao_tuong.jpeg', type: 'file', file: { url: notionUrl } }] }
    }
  }), { name: 'nv08_lao_tuong.jpeg', url: notionUrl, source: 'notion' });
});
