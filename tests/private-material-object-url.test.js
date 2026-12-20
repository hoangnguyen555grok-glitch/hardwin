'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function pruningHarness() {
  const revoked = [];
  const context = {
    privateMaterialObjectUrls: new Map([
      ['live-layer', 'blob:live-layer'],
      ['undo-snapshot', 'blob:undo-snapshot'],
      ['unused', 'blob:unused']
    ]),
    resourceLibrary: { images: [{ privateMaterialId: 'live-layer' }] },
    scenes: [{ objects: [{ privateMaterialId: 'live-layer' }] }],
    symbolLibrary: [{ objects: [{ privateMaterialId: 'live-layer' }] }],
    history: ['{"privateMaterialId":"undo-snapshot"}'],
    URL: { revokeObjectURL(url) { revoked.push(url); } }
  };
  const start = editor.indexOf('function prunePrivateMaterialObjectUrls(){');
  const end = editor.indexOf('\nfunction updateHistoryButtons(){', start);
  assert.ok(start >= 0 && end > start, 'object URL pruning helper exists');
  vm.createContext(context);
  vm.runInContext(editor.slice(start, end) + '\nglobalThis.runPrune=prunePrivateMaterialObjectUrls;', context);
  return { context, revoked };
}

test('private image URLs remain alive while live layers or undo snapshots reference them', () => {
  const { context, revoked } = pruningHarness();
  context.runPrune();
  assert.deepEqual([...context.privateMaterialObjectUrls.keys()].sort(), ['live-layer', 'undo-snapshot']);
  assert.deepEqual(revoked, ['blob:unused']);
});

test('private image URL pruning is wired to undo-history truncation and redo-branch removal', () => {
  assert.match(editor, /const droppedFuture=historyIndex<history\.length-1/);
  assert.match(editor, /let historyChars=history\.reduce[\s\S]*?trimmed=true/);
  assert.match(editor, /if\(droppedFuture\|\|trimmed\)\{pruneHistoryAssetStore\(\);prunePrivateMaterialObjectUrls\(\)\}/);
});

test('failed private-material insertion releases URLs that are no longer referenced', () => {
  assert.match(editor, /catch\(error\)\{prunePrivateMaterialObjectUrls\(\);toast\(\(error\?\.message\|\|'Không thể đưa vật liệu cá nhân vào Edit\.'/);
  assert.match(editor, /try\{return await bridgeInsertPrivateMaterial\(item\)\}catch\(error\)\{prunePrivateMaterialObjectUrls\(\);throw error\}/);
});

test('editor inline JavaScript remains syntactically valid', () => {
  const match = editor.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(match, 'editor inline script should exist');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'index.html inline script' }));
});
