'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('Facial Rig is a native stage layer rendered with keyframed eyes, brows and mouth', () => {
  assert.ok(html.includes("else if(o.type==='face')drawFaceRig(o,s,w,h)"));
  assert.ok(html.includes('function drawFaceRig(o,s,w,h){'));
  for (const property of ['eyeOpen', 'mouthOpen', 'mouthSmile', 'browTilt', 'eyeScale', 'eyeLookX', 'eyeLookY']) {
    assert.ok(html.includes(property + ':mix(' + "'" + property + "'" + ')'));
  }
});

test('Facial Rig can be parented to an image head or head bone', () => {
  const start = html.indexOf('function createFaceRigFromSelection(){');
  const end = html.indexOf('\nfunction writeFaceKey', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.match(source, /\['image','bone'\]\.includes\(parent\.type\)/);
  assert.match(source, /parentId:parent\.id/);
  assert.match(source, /makeObject\('face'/);
});

test('expression presets create timeline keys and support natural blink sequences', () => {
  assert.ok(html.includes('function applyFaceExpression(face,preset){'));
  for (const expression of ['neutral', 'happy', 'sad', 'surprised', 'angry', 'talking']) {
    assert.ok(html.includes(expression + ':{eyeOpen:'));
  }
  const start = html.indexOf('function generateFaceBlinkKeys(face){');
  const end = html.indexOf('\nasync function generateFaceLipSync', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.ok(source.includes('writeFaceKey(face,at+2,{eyeOpen:.035})'));
  assert.ok(source.includes('writeFaceKey(face,at+4,{eyeOpen:.92})'));
});

test('automatic lip sync analyzes an audio track locally and creates mouth-open keys', () => {
  const start = html.indexOf('async function generateFaceLipSync(face,audioId){');
  const end = html.indexOf('\nfunction bindFaceRigInspector', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.ok(source.includes('decodeAudioData'));
  assert.ok(source.includes('const samples=[]'));
  assert.ok(source.includes('Math.sqrt(sum/count)'));
  assert.ok(source.includes("writeFaceKey(face,item.frame,{mouthOpen:smoothed,mouthShape:'auto'})"));
  assert.ok(source.includes("await audioContext.close()"));
  assert.ok(!source.includes('fetch(/api/'));
});

test('Facial Rig inspector exposes expressions, blink generation and audio lip sync controls', () => {
  for (const id of ['faceEyeOpen', 'faceEyeScale', 'faceMouthOpen', 'faceSmile', 'faceBrow', 'faceMouthShape', 'faceGenerateBlinks', 'faceAudioSource', 'faceGenerateLipSync']) {
    assert.ok(html.includes("id='" + id + "'") || html.includes('id="' + id + '"'));
  }
  assert.ok(html.includes('id="addFaceRig"'));
  assert.ok(html.includes('data-face-expression='));
});

test('updated inline editor JavaScript parses after adding the Facial Rig', () => {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotThrow(() => new vm.Script(html.slice(start + 8, end)));
});
