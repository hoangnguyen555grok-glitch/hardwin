'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('video export samples fractional source frames for smoother output above project FPS', () => {
  const start = html.indexOf('async function exportVideo(previewMode=false){');
  const end = html.indexOf("\n$('exportVideo').onclick", start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);

  assert.match(source, /const sourceFrame=Math\.min\(sceneMax,frameCursor\*FPS\/fps\)/);
  assert.doesNotMatch(source, /Math\.round\(frameCursor\*FPS\/fps\)/);
});

test('video export schedules frame deadlines against a monotonic clock to limit timer drift', () => {
  const start = html.indexOf('async function exportVideo(previewMode=false){');
  const end = html.indexOf("\n$('exportVideo').onclick", start);
  const source = html.slice(start, end);

  assert.match(source, /nextFrameAt=performance\.now\(\)/);
  assert.match(source, /nextFrameAt\+=1000\/fps/);
  assert.match(source, /setTimeout\(renderNext,Math\.max\(0,nextFrameAt-performance\.now\(\)\)\)/);
});

test('the animation state evaluator interpolates values for fractional frame positions', () => {
  const start = html.indexOf('function stateAt(o,f){');
  const end = html.indexOf('\nfunction nextStageImagePlacement', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);

  assert.match(source, /let t=\(f-a\.frame\)\/\(b\.frame-a\.frame\|\|1\)/);
  assert.match(source, /mix=k=>sa\[k\]\+\(sb\[k\]-sa\[k\]\)\*t/);
});
