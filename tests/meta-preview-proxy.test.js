'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchMetaImage } = require('../api/materials/meta-preview')._test;

test('Meta image proxy downloads only approved HTTPS CDN image bytes', async () => {
  const bytes = Uint8Array.from([137, 80, 78, 71]);
  const result = await fetchMetaImage('https://scontent.xx.fbcdn.net/image.png?sig=fresh', async url => {
    assert.equal(url, 'https://scontent.xx.fbcdn.net/image.png?sig=fresh');
    return new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } });
  });
  assert.equal(result.contentType, 'image/png');
  assert.deepEqual([...result.bytes], [...bytes]);
});

test('Meta image proxy validates redirect destinations before fetching them', async () => {
  const visited = [];
  const result = await fetchMetaImage('https://scontent.xx.fbcdn.net/image.png', async url => {
    visited.push(url);
    if (visited.length === 1) {
      return new Response(null, { status: 302, headers: { location: 'https://cdn.fbsbx.com/image.webp?sig=fresh' } });
    }
    return new Response(Uint8Array.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/webp' } });
  });
  assert.equal(visited.length, 2);
  assert.equal(result.contentType, 'image/webp');
});

test('Meta image proxy rejects untrusted hosts and non-image responses', async () => {
  let called = false;
  await assert.rejects(
    fetchMetaImage('https://example.com/image.png', async () => { called = true; }),
    /not allowed/
  );
  assert.equal(called, false);
  await assert.rejects(
    fetchMetaImage('https://scontent.xx.fbcdn.net/page', async () =>
      new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })
    ),
    /non-image/
  );
});
