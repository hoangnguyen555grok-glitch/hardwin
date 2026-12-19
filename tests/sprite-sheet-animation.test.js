'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function sourceBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0, `Missing source marker: ${startMarker}`);
  assert.ok(end > start, `Missing end source marker: ${endMarker}`);
  return html.slice(start, end);
}

const frameIndexSource = sourceBetween(
  'function spriteSheetFrameIndex(',
  '\nfunction drawSpriteSheetFrame('
);
const spriteSheetFrameIndex = new Function(
  `${frameIndexSource}; return spriteSheetFrameIndex;`
)();

test('sprite sheet loops through cells at its own FPS', () => {
  const config = {
    columns: 4,
    rows: 1,
    frameCount: 4,
    fps: 12,
    playback: 'loop',
    startFrame: 0
  };

  assert.deepEqual(
    [0, 2, 4, 6, 8].map(frame => spriteSheetFrameIndex(config, frame, 24)),
    [0, 1, 2, 3, 0]
  );
});

test('one-shot sprite playback holds on its final frame', () => {
  const config = {
    columns: 4,
    rows: 1,
    frameCount: 4,
    fps: 12,
    playback: 'once',
    startFrame: 0
  };

  assert.deepEqual(
    [0, 2, 4, 6, 8, 20].map(frame => spriteSheetFrameIndex(config, frame, 24)),
    [0, 1, 2, 3, 3, 3]
  );
});

test('ping-pong sprite playback reverses without duplicating end cells', () => {
  const config = {
    columns: 4,
    rows: 1,
    frameCount: 4,
    fps: 12,
    playback: 'pingpong',
    startFrame: 0
  };

  assert.deepEqual(
    [0, 2, 4, 6, 8, 10, 12].map(frame => spriteSheetFrameIndex(config, frame, 24)),
    [0, 1, 2, 3, 2, 1, 0]
  );
});

test('sprite playback respects its start frame and clamps frame count to grid capacity', () => {
  const config = {
    columns: 2,
    rows: 2,
    frameCount: 99,
    fps: 12,
    playback: 'loop',
    startFrame: 6
  };

  assert.equal(spriteSheetFrameIndex(config, 5, 24), 0);
  assert.equal(spriteSheetFrameIndex(config, 6, 24), 0);
  assert.equal(spriteSheetFrameIndex(config, 8, 24), 1);
  assert.equal(spriteSheetFrameIndex(config, 30, 24), 0);
});

test('renderer crops the selected cell from the source sprite sheet', () => {
  const drawSource = sourceBetween(
    'function drawSpriteSheetFrame(',
    '\nfunction configureSpriteSheet('
  );
  const calls = [];
  const ctx = { drawImage: (...args) => calls.push(args) };
  const drawSpriteSheetFrame = new Function(
    'ctx',
    'FPS',
    `${frameIndexSource}; ${drawSource}; return drawSpriteSheetFrame;`
  )(ctx, 24);

  const image = { naturalWidth: 400, naturalHeight: 100 };
  const config = {
    enabled: true,
    columns: 4,
    rows: 1,
    frameCount: 4,
    fps: 12,
    playback: 'loop',
    startFrame: 0
  };

  assert.equal(drawSpriteSheetFrame(image, config, 80, 60, 2), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [image, 100, 0, 100, 100, -40, -30, 80, 60]);
});

test('stage renderer uses sprite-sheet frames while normal images keep existing character rendering', () => {
  const drawObject = sourceBetween('function drawObject(', '\nfunction drawParallaxLayer(');
  assert.match(drawObject, /o\.spriteSheet\?\.enabled\)drawSpriteSheetFrame/);
  assert.match(drawObject, /drawCharacterSkinnedMesh\(o,s,w,h,f,siblings,editing\)/);
});

test('image motion presets create timeline keyframes and export uses the same renderer', () => {
  const motion = sourceBetween('function applyImageMotionPreset(', '\nfunction setProperty(');
  assert.match(motion, /o\.keys\.sort\(\(a,b\)=>a\.frame-b\.frame\)/);
  assert.match(motion, /case 'dash-right'/);
  assert.match(motion, /case 'spin'/);

  const exportFrame = sourceBetween(
    'function renderExportFrame(',
    '\nfunction blobFromCanvas('
  );
  assert.match(exportFrame, /draw\(true,transparent,scale\)/);
});

test('sprite animation start time is rescaled when the project FPS changes', () => {
  const timeline = sourceBetween('function setTimelineSettings(', "\n$('duplicateFrameBtn')");
  assert.match(timeline, /o\.spriteSheet\.startFrame=Math\.round\(Number\(o\.spriteSheet\.startFrame\)\/oldFps\*FPS\)/);
});
