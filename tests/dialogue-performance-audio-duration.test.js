'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function loadSchedule() {
  const start = editor.indexOf('function buildMotionFrameSchedule(');
  const end = editor.indexOf('\nfunction generateFaceActingKeys', start);
  assert.ok(start >= 0 && end > start, 'motion frame scheduler should exist');
  const sandbox = {};
  vm.runInNewContext(editor.slice(start, end) + '\nglobalThis.buildMotionFrameSchedule = buildMotionFrameSchedule;', sandbox);
  return sandbox.buildMotionFrameSchedule;
}

test('short dialogue scales speaking keyframes to fit the selected audio', () => {
  const schedule = loadSchedule();
  const result = JSON.parse(JSON.stringify(schedule([0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60], 30)));
  assert.equal(result[0].offset, 0);
  assert.equal(result.at(-1).offset, 30);
  assert.ok(result.every((item, index) => index === 0 || item.offset > result[index - 1].offset));
});

test('long dialogue repeats speaking motion without duplicating cycle boundary keys', () => {
  const schedule = loadSchedule();
  const result = JSON.parse(JSON.stringify(schedule([0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60], 150)));
  assert.equal(result[0].offset, 0);
  assert.equal(result.at(-1).offset, 150);
  assert.ok(result.some(item => item.offset === 66), 'second cycle should continue after the shared boundary');
  assert.equal(result.filter(item => item.offset === 60).length, 1);
  assert.ok(result.every((item, index) => index === 0 || item.offset > result[index - 1].offset));
});

test('dialogue performance reads audio duration and extends both body and face acting', () => {
  assert.match(editor, /audioBuffer\.duration\*FPS/);
  assert.match(editor, /applyCharacterMotionPreset\('speak',\{durationFrames\}\)/);
  assert.match(editor, /generateFaceActingKeys\(face,'natural',durationFrames\)/);
  assert.match(editor, /audioContext\.close\(\)/);
});

test('editor inline JavaScript remains syntactically valid', () => {
  const match = editor.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(match, 'editor inline script should exist');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'index.html inline script' }));
});
