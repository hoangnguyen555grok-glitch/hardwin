'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'material-image-search.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'library.html'), 'utf8');

test('external image search script parses as valid JavaScript', () => {
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'material-image-search.js' }));
});

test('community library loads the image search alongside its existing local search', () => {
  assert.match(html, /community-library\.js/);
  assert.match(html, /material-image-search\.js/);
});

test('image search offers animation-film material topics', () => {
  for (const topic of ['Cổ đại', 'Hiện đại', 'Nhân vật', 'Vũ khí', 'Thiên nhiên', 'Bãi biển', 'Đạo cụ', 'Hiệu ứng', 'Hoạt hình']) {
    assert.ok(source.includes(topic), 'missing topic: ' + topic);
  }
});

test('image search uses Wikimedia Commons without date restrictions or API credentials', () => {
  assert.match(source, /commons\.wikimedia\.org\/w\/api\.php/);
  assert.match(source, /origin:"\*"/);
  assert.match(source, /credentials:"omit"/);
  assert.doesNotMatch(source, /gsr(?:start|end|dir|user|userprefix)/);
  assert.match(source, /iiprop:"url\|extmetadata"/);
});

test('external results show source and license metadata and support copying the direct image URL', () => {
  assert.match(source, /LicenseShortName/);
  assert.match(source, /descriptionurl/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /loading="lazy"|img\.loading="lazy"/);
});
