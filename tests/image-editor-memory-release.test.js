'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('closing Image Editor releases its full-resolution working and selection canvases', () => {
  assert.match(editor, /function closeImageEditor\(\)[\s\S]*?state\.workCanvas,state\.selectionCanvas[\s\S]*?canvas\.width=0;canvas\.height=0/);
  assert.match(editor, /state\.sourceImage\.removeAttribute\('src'\)/);
});

test('Auto Cutout releases its temporary inference canvas and checks for a closed editor', () => {
  assert.match(editor, /if\(imageEditorState!==state\)throw new Error\('Image Editor đã đóng trước khi hoàn tất\.'\);[\s\S]*?landmarker\.detect\(inputCanvas\)[\s\S]*?inputCanvas\.width=inputCanvas\.height=0/);
});

test('Auto Cutout frees per-part canvases and the hidden source decode after extracting layers', () => {
  assert.match(editor, /regionCanvas\.width=regionCanvas\.height=0;partCanvas\.width=partCanvas\.height=0;croppedCanvas\.width=croppedCanvas\.height=0/);
  assert.match(editor, /matteCanvas\.width=matteCanvas\.height=0;outputCanvas\.width=outputCanvas\.height=0/);
  assert.match(editor, /sourceObject\.cutoutSourceBackup=true;sourceObject\.img=null/);
});

test('temporary selection extraction canvases are released after exporting layer data', () => {
  assert.match(editor, /partCanvas\.toDataURL\('image\/png'\);bodyUrl=bodyCanvas\.toDataURL\('image\/png'\)[\s\S]*?partCanvas\.width=partCanvas\.height=bodyCanvas\.width=bodyCanvas\.height=0/);
});

test('editor inline JavaScript remains syntactically valid after memory cleanup changes', () => {
  const match = editor.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(match, 'editor inline script should exist');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'index.html inline script' }));
});
