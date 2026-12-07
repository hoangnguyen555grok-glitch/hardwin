'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pages = ['index.html', 'materials.html', 'library.html', 'audio.html'];
const iconUrl = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRYHE1V2gwMtLSOzrCNG-C3zeWnRj-i1GtkR8pLxDeUJQ&amp;s=10';

for (const page of pages) {
  test(`${page} exposes the Geed Hardwin brand icon outside the page`, () => {
    const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
    assert.match(html, /<link rel="icon" href="[^"]+"/i);
    assert.match(html, /<link rel="apple-touch-icon" href="[^"]+"/i);
    assert.match(html, /<meta property="og:image" content="[^"]+"/i);
    assert.match(html, /<meta name="twitter:image" content="[^"]+"/i);
    assert.ok(html.includes(iconUrl), 'uses the same existing Geed Hardwin brand image');
  });
}
