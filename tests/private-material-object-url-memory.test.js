'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('cached Notion object URLs stay alive while live layers, resources, or undo snapshots reference them', () => {
  assert.match(editor, /function prunePrivateMaterialObjectUrls\(\)[\s\S]*?for\(const asset of resourceLibrary\.images\|\|\[\]\)[\s\S]*?for\(const sc of scenes\)[\s\S]*?for\(const def of symbolLibrary\)[\s\S]*?retainedByHistory\.add\(match\[1\]\)/);
  assert.match(editor, /if\(referenced\.has\(id\)\|\|retainedByHistory\.has\(id\)\)continue;[\s\S]*?URL\.revokeObjectURL\(url\);privateMaterialObjectUrls\.delete\(id\)/);
});

test('object URL pruning runs only when undo history drops snapshots', () => {
  assert.match(editor, /const droppedFuture=historyIndex<history\.length-1/);
  assert.match(editor, /let historyChars=history\.reduce\([\s\S]*?trimmed=false/);
  assert.match(editor, /if\(droppedFuture\|\|trimmed\)prunePrivateMaterialObjectUrls\(\)/);
});

test('failed private-material insertion paths release unreferenced cached URLs', () => {
  assert.match(editor, /catch\(error\)\{prunePrivateMaterialObjectUrls\(\);toast\(\(error\?\.message\|\|'Không thể đưa vật liệu cá nhân vào Edit\.'/);
  assert.match(editor, /try\{return await bridgeInsertPrivateMaterial\(item\)\}catch\(error\)\{prunePrivateMaterialObjectUrls\(\);throw error\}/);
});

test('editor inline JavaScript remains syntactically valid', () => {
  const match = editor.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(match, 'editor inline script should exist');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'index.html inline script' }));
});
