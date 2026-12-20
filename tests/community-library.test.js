'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const editor = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const page = fs.readFileSync(path.join(root, 'library.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'lib/community-library.js'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'assets/community-library.json'), 'utf8'));
const docs = fs.readFileSync(path.join(root, 'docs/COMMUNITY-ASSET-LIBRARY.md'), 'utf8');

test('editor and public library merge public Notion assets with the static catalog', () => {
  assert.match(editor, /fetch\('\/assets\/community-library\.json'/);
  assert.match(editor, /fetch\('\/api\/community-assets'/);
  assert.match(editor, /href="\/library\.html"/);
  assert.match(page, /Kho vật liệu/);
  assert.ok(catalog.assets.some(asset => asset.id === 'bg-nature-demo-01' && asset.status === 'published'));
  assert.equal(catalog.schemaVersion, 2);
});

test('catalog structure contains six community categories and media support', () => {
  for (const category of ['backgrounds','characters','props','audio','effects','fonts']) {
    assert.ok(page.includes(category) || script.includes(category), 'missing category '+category);
  }
  for (const mediaType of ['image','audio','video','font']) assert.ok(script.includes(mediaType));
});

test('community page loads both the Notion API and static catalog and renders safely', () => {
  assert.match(script, /readJson\('\/assets\/community-library\.json'/);
  assert.match(script, /readJson\('\/api\/community-assets'/);
  assert.match(script, /createElement\('article'\)/);
  assert.match(script, /textContent/);
  assert.match(script, /normalizeAsset/);
  assert.match(script, /metadataOnly/);
  assert.match(script, /sessionStorage\.setItem\('geedCommunityAssetHandoff'/);
  assert.match(script, /＋ Đưa lên sân khấu · Edit/);
  assert.match(script, /lên sân khấu trong Edit/);
  assert.match(editor, /async function bridgeAddCommunityAsset/);
  assert.match(editor, /makeObject\('image'/);
  assert.match(editor, /consumeCommunityAssetHandoff/);
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'lib/community-library.js' }));
});

test('contributions submit only public HTTPS URLs through GitHub Issues, never file bytes', () => {
  assert.match(page, /Đề xuất tài nguyên bằng link/);
  assert.match(page, /Đường dẫn tệp HTTPS công khai/);
  assert.match(script, /https:\/\/github\.com\/hoangnguyen555grok-glitch\/hardwin\/issues\/new/);
  assert.match(script, /HTTPS công khai trực tiếp đến tệp/);
  assert.doesNotMatch(page, /<input[^>]+type="file"/i);
  assert.doesNotMatch(script, /FileReader|XMLHttpRequest|FormData\([^)]*files/i);
});

test('external asset loading is direct and the editor stores URLs instead of binaries', () => {
  assert.match(editor, /safeCommunityAssetUrl/);
  assert.match(editor, /crossOrigin='anonymous'/);
  assert.match(editor, /externalUrl:url/);
  assert.match(editor, /tệp không được tải lên Geed Hardwin/);
  assert.match(docs, /does \*\*not\*\* receive or store community media files/);
  assert.match(docs, /CORS/);
});

test('community images with a public thumbnail can be inserted as preview layers without importing unsupported originals', () => {
  assert.match(script, /supportsEditor: raw\.supportsEditor === true && \['image','audio'\]/);
  assert.match(script, /supportsPreviewEditor: raw\.mediaType === 'image' && Boolean\(thumbnailUrl\) && !metadataOnly/);
  assert.match(script, /＋ Dùng ảnh xem trước trong Edit/);
  assert.match(script, /sessionStorage\.setItem\('geedCommunityAssetHandoffMode', 'preview'\)/);
  assert.match(editor, /const usePreview=args\.usePreview===true/);
  assert.match(editor, /const sourceUrl=usePreview\?asset\.thumbnailUrl:asset\.url/);
  assert.match(editor, /communityPreview:usePreview/);
  assert.match(editor, /consumeCommunityAssetHandoff/);
  assert.match(editor, /Video và font đang ở chế độ xem trước/);
});

test('no private uploads, storage APIs or database writes are introduced', () => {
  assert.doesNotMatch(script, /localStorage|indexedDB|supabase|R2/);
  // The community page may load the shared Supabase Auth client; forbid storage uploads, not authentication.
  assert.doesNotMatch(page, /storage\/v1|upload\.do/i);
});
