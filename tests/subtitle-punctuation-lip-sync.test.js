'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function loadSubtitleWordTimings() {
  const start = editor.indexOf('function subtitleWordTimings(');
  const end = editor.indexOf('\\nfunction createSubtitleVisemeKeys', start);
  assert.ok(start >= 0 && end > start, 'subtitle timing helper should exist');
  const sandbox = {};
  vm.runInNewContext(editor.slice(start, end) + '\\nglobalThis.subtitleWordTimings = subtitleWordTimings;', sandbox);
  return sandbox.subtitleWordTimings;
}

test('subtitle word timing preserves Vietnamese words and cue boundaries', () => {
  const timings = loadSubtitleWordTimings();
  const result = JSON.parse(JSON.stringify(timings('Xin chào, đồng đội!', 12, 112)));
  assert.equal(result[0].token, 'Xin');
  assert.equal(result.at(-1).token, '!');
  assert.equal(result[0].start, 12);
  assert.equal(result.at(-1).end, 112);
  assert.ok(result.some(item => item.token === 'chào'));
  assert.ok(result.some(item => item.token === 'đồng'));
});

test('comma and sentence punctuation reserve closed-mouth pause time', () => {
  const timings = loadSubtitleWordTimings();
  const result = JSON.parse(JSON.stringify(timings('Xin chào, đồng đội!', 0, 120)));
  const comma = result.find(item => item.token === ',');
  const exclamation = result.find(item => item.token === '!');
  const nextWord = result.find(item => item.token === 'đồng');
  assert.ok(comma && comma.pause && comma.end > comma.start);
  assert.ok(exclamation && exclamation.pause && exclamation.end > exclamation.start);
  assert.ok(nextWord.start >= comma.end, 'next word must begin after comma pause');
});

test('subtitle lip-sync closes the mouth during punctuation pauses', () => {
  assert.match(editor, /const timings=subtitleWordTimings\\(cue\\.text,start,end\\)/);
  assert.match(editor, /if\\(timing\\.pause\\)\\{keyframes\\.set\\(timing\\.start,\\{mouthShape:'M',mouthOpen:0,mouthSmile:0\\}\\);continue\\}/);
});

test('editor inline JavaScript remains syntactically valid', () => {
  const match = editor.match(/<script>\\s*([\\s\\S]*?)<\\/script>/);
  assert.ok(match, 'editor inline script should exist');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'index.html inline script' }));
});
