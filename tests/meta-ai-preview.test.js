'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isMetaAiShareUrl, decodeHtml, parseTagAttributes,
  isAllowedMetaImageUrl, extractRenderedMetaImage
} = require('../api/materials/meta-preview')._test;

test('only public Meta AI share URLs are accepted', () => {
  assert.equal(isMetaAiShareUrl('https://www.meta.ai/share/m/hysJhzHVvl'), true);
  assert.equal(isMetaAiShareUrl('https://meta.ai/share/m/abc_123'), true);
  assert.equal(isMetaAiShareUrl('http://www.meta.ai/share/m/abc'), false);
  assert.equal(isMetaAiShareUrl('https://evil.example/share/m/abc'), false);
  assert.equal(isMetaAiShareUrl('https://www.meta.ai/'), false);
});

test('HTML attributes decode Meta CDN query parameters', () => {
  assert.equal(decodeHtml('https://cdn.fbcdn.net/image.webp?a=1&amp;b=2'), 'https://cdn.fbcdn.net/image.webp?a=1&b=2');
  assert.equal(parseTagAttributes('<img alt="Shared media" src="https://scontent.fbcdn.net/a.webp?a=1&amp;b=2">').alt, 'Shared media');
});

test('only Meta-owned image CDN hosts are allowed', () => {
  assert.equal(isAllowedMetaImageUrl('https://scontent-sin11-1.xx.fbcdn.net/v/t39/image.webp?sig=abc'), true);
  assert.equal(isAllowedMetaImageUrl('https://media.a.metaaiusercontent.com/image?id=123'), true);
  assert.equal(isAllowedMetaImageUrl('https://evil.example/image.webp'), false);
  assert.equal(isAllowedMetaImageUrl('http://scontent.fbcdn.net/image.webp'), false);
});

test('rendered Meta HTML returns the shared image URL and decodes ampersands', () => {
  const html = '<img alt="decorative" src="https://scontent.fbcdn.net/background.webp"><img alt="Shared media" src="https://scontent.fbcdn.net/image.webp?a=1&amp;b=2">';
  assert.equal(extractRenderedMetaImage(html), 'https://scontent.fbcdn.net/image.webp?a=1&b=2');
});

test('rendered Meta HTML never accepts arbitrary external image URLs', () => {
  assert.equal(extractRenderedMetaImage('<img alt="Shared media" src="https://evil.example/image.webp">'), null);
});
