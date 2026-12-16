'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function harness(start = 30, end = 600) {
  const face = { id: 'face', type: 'face', inFrame: 0, outFrame: end, width: 200, height: 180, x: 0, y: 0, scale: 1, rotation: 0, keys: [] };
  const context = {
    frame: start, FPS: 30, MAX: 1800, face,
    renderAll() {}, recordHistory() {}, toast() {},
    stateAt(o) {
      return { x: o.x, y: o.y, scale: o.scale, rotation: o.rotation, eyeOpen: .92, eyeLookX: 0, eyeLookY: 0, browTilt: 0, mouthSmile: 0, mouthOpen: 0, mouthShape: 'auto' };
    },
    writeFaceKey(o, at, patch) { o.keys.push({ frame: at, state: patch }); }
  };
  const from = html.indexOf('function buildMotionFrameSchedule(');
  const to = html.indexOf('\nfunction generateFaceBlinkKeys(face){', from);
  assert.ok(from >= 0 && to > from, 'acting helper block exists');
  vm.createContext(context);
  vm.runInContext(html.slice(from, to) + '\nglobalThis.run=generateFaceActingKeys;', context);
  return { context, face, run: context.run };
}

test('natural acting creates a short sequence of gaze, blink, brow and head-motion keys', () => {
  const { face, run } = harness();
  const result = run(face, 'natural');
  assert.equal(result.style, 'natural');
  assert.ok(result.keyframes >= 8);
  assert.ok(face.keys.some(k => k.state.eyeLookX < 0));
  assert.ok(face.keys.some(k => k.state.eyeLookX > 0));
  assert.ok(face.keys.some(k => k.state.eyeOpen < .1));
  assert.ok(face.keys.some(k => Math.abs(k.state.rotation) > 0));
  assert.ok(face.keys.every(k => k.frame >= 30 && k.frame <= 186));
});

test('thinking acting uses a distinct gaze and brow sequence', () => {
  const { face, run } = harness();
  const result = run(face, 'thinking');
  assert.equal(result.style, 'thinking');
  assert.ok(face.keys.some(k => k.state.eyeLookY < 0));
  assert.ok(face.keys.some(k => k.state.browTilt !== 0));
});

test('acting sequence is clamped to the Face Rig clip end', () => {
  const { face, run } = harness(90, 160);
  const result = run(face, 'natural');
  assert.equal(result.endFrame, 160);
  assert.ok(face.keys.every(k => k.frame <= 160));
});

test('acting refuses clips too short for a meaningful sequence', () => {
  const { face, run } = harness(50, 70);
  assert.throws(() => run(face, 'natural'), /quá ngắn/);
});

test('Face Rig inspector exposes both acting presets and action handlers', () => {
  assert.ok(html.includes("id='faceGenerateActing'"));
  assert.ok(html.includes("id='faceGenerateThinking'"));
  assert.ok(html.includes("generateFaceActingKeys(face,'natural',durationFrames)"));
  assert.ok(html.includes("generateFaceActingKeys(face,'thinking')"));
});

test('body motion presets include a multi-joint speaking gesture sequence', () => {
  assert.ok(html.includes('speak:{frames:[0,6,12,18,24,30,36,42,48,54,60]'));
  assert.ok(html.includes('data-motion-preset="speak"'));
  assert.ok(html.includes('rightUpperArm:[-12,-24,-38,-20,-8,-28,-42,-18,-10,-20,-12]'));
  assert.ok(html.includes('rightForearm:[18,32,12,38,22,42,16,34,20,30,18]'));
});

test('dialogue performance combines body speaking preset with linked face acting', () => {
  assert.ok(html.includes('async function generateDialoguePerformance()'));
  assert.ok(html.includes("applyCharacterMotionPreset('speak',{durationFrames})"));
  assert.ok(html.includes("generateFaceActingKeys(face,'natural',durationFrames)"));
  assert.ok(html.includes('id="dialoguePerformance"'));
  assert.ok(html.includes("item.type==='face'&&(!headBoneId||item.parentId===headBoneId)"));
});

test('inline editor JavaScript parses after acting automation changes', () => {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotThrow(() => new vm.Script(html.slice(start + 8, end)));
});
