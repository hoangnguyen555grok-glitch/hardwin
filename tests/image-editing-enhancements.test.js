'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('Image Editor adds rectangular and elliptical selection plus invert and cut controls', () => {
  for (const id of ['imageEditorRectSelectMode', 'imageEditorEllipseSelectMode', 'imageEditorInvertSelection', 'imageEditorCutSelection']) {
    assert.ok(html.includes('id="' + id + '"'));
  }
  assert.ok(html.includes('function imageEditorSelectionShapePoints(start,end,mode)'));
});

test('clearing a selection preserves prior cut-to-transparent edits and supports undo', () => {
  assert.ok(html.includes("state.actions.push({type:'clearSelection'})"));
  assert.ok(html.includes("action.type==='clearSelection'"));
  assert.match(html, /function imageEditorHasSelection\([\s\S]*?else if\(action\.type==='clearSelection'\)active=false/);
});

test('selection inversion and deletion are undoable actions in the existing editor history', () => {
  assert.ok(html.includes("state.actions.push({type:'invertSelection'})"));
  assert.ok(html.includes("state.actions.push({type:'cutSelection'})"));
  assert.ok(html.includes("context.globalCompositeOperation='destination-out'"));
});

test('image merge is current-frame, guarded and non-destructive', () => {
  const start = html.indexOf('async function mergeSelectedImages(){');
  const end = html.indexOf('\nfunction renderLayers()', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.ok(source.includes("makeObject('image'"));
  assert.ok(source.includes('inFrame:frame,outFrame:frame'));
  assert.ok(source.includes('item.hiddenFrames=[...new Set'));
  assert.ok(content.includes('Array.isArray(o.hiddenFrames)&&o.hiddenFrames.includes(f)'));
  assert.ok(source.includes('drawParallaxLayer(item,frame,false,1,null,objects())'));
  assert.ok(!source.includes('camera=cameraAt(frame)'));
  assert.ok(!source.includes('removeObjectsByIds'));
  assert.ok(!source.includes('resourceLibrary.images.push'));
});

test('updated inline editor JavaScript parses', () => {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotThrow(() => new vm.Script(html.slice(start + 8, end)));
});
