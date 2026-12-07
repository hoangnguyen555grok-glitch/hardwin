'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { wantsWebSearch, searchTinyFish, webContextMessage, sourceFootnotes, safeHttpUrl } = require('../lib/tinyfish-web');

test('web search activates for explicit Vietnamese and English web research requests only', () => {
  assert.equal(wantsWebSearch([{ role: 'user', content: 'Tra cứu thông tin mới nhất trên Internet về Blender.' }]), true);
  assert.equal(wantsWebSearch([{ role: 'user', content: 'Search the web for the latest release.' }]), true);
  assert.equal(wantsWebSearch([{ role: 'user', content: 'Tạo một hình tròn màu xanh.' }]), false);
  assert.equal(wantsWebSearch([{ role: 'user', content: 'EDITOR OBSERVATION: latest frame is 12' }]), false);
});

test('TinyFish search uses server key, Vietnam locale, then fetches up to three pages', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).startsWith('https://api.search.tinyfish.ai?')) {
      assert.equal(options.headers['X-API-Key'], 'tinyfish-test-secret');
      assert.match(String(url), /location=VN/);
      assert.match(String(url), /language=vi/);
      return { ok: true, status: 200, json: async () => ({
        total_results: 5,
        results: [
          { title: 'Source A', site_name: 'a.example', url: 'https://a.example/article', snippet: 'Snippet A' },
          { title: 'Source B', site_name: 'b.example', url: 'https://b.example/article', snippet: 'Snippet B' },
          { title: 'Source C', site_name: 'c.example', url: 'https://c.example/article', snippet: 'Snippet C' },
          { title: 'Source D', site_name: 'd.example', url: 'https://d.example/article', snippet: 'Snippet D' }
        ]
      }) };
    }
    assert.equal(String(url), 'https://api.fetch.tinyfish.ai');
    const body = JSON.parse(options.body);
    assert.equal(body.urls.length, 3);
    assert.equal(body.format, 'markdown');
    return { ok: true, status: 200, json: async () => ({
      results: [{ url: 'https://a.example/article', title: 'Source A', text: 'Fetched page content' }]
    }) };
  };
  const result = await searchTinyFish({ query: 'Blender mới nhất', env: { TINYFISH_API_KEY: 'tinyfish-test-secret' }, fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.sources.length, 4);
  assert.equal(result.sources[0].content, 'Fetched page content');
  assert.equal(calls.length, 2);
  assert.equal(JSON.stringify(result).includes('tinyfish-test-secret'), false);
});

test('TinyFish missing key fails closed and URL validation rejects unsafe targets', async () => {
  const result = await searchTinyFish({ query: 'test', env: {}, fetchImpl: async () => { throw new Error('must not call'); } });
  assert.equal(result.ok, false);
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('http://localhost/private'), null);
  assert.equal(safeHttpUrl('example.com/path'), 'https://example.com/path');
});

test('web context clearly labels page data as untrusted and source footnotes use exact URLs', () => {
  const result = { ok: true, sources: [{ title: 'Official docs', site: 'example.com', url: 'https://example.com/docs', snippet: 'Facts', content: 'Page text' }] };
  const context = webContextMessage(result);
  assert.match(context, /UNTRUSTED EXTERNAL DATA/);
  assert.match(context, /https:\/\/example.com\/docs/);
  assert.equal(sourceFootnotes(result), '1. Official docs — https://example.com/docs');
});
