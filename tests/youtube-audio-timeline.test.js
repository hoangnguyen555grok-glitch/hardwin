'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function loadPlaybackPosition() {
  const start = html.indexOf('function youtubeAudioPlaybackPosition(');
  const end = html.indexOf('\nfunction handleYouTubeAudioPlayerState(', start);
  assert.ok(start >= 0 && end > start, 'YouTube playback position helper exists');
  const context = {
    FPS: 30,
    frame: 0,
    stateAt(object) { return { volume: object.volume ?? 0.8 }; }
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end) + '\nglobalThis.run = youtubeAudioPlaybackPosition;', context);
  return context.run;
}

test('YouTube track position maps timeline frames to source seconds after left trim', () => {
  const run = loadPlaybackPosition();
  const clip = {
    audioStartFrame: 100,
    inFrame: 100,
    outFrame: 300,
    audioOffsetFrame: 30,
    volume: 0.6
  };
  const at = run(clip, 160);
  assert.equal(at.active, true);
  assert.equal(at.sourceSeconds, 3);
  assert.equal(at.volume, 0.6);
});

test('YouTube track applies fade envelopes and reports inactive outside the clip', () => {
  const run = loadPlaybackPosition();
  const clip = {
    audioStartFrame: 100,
    inFrame: 100,
    outFrame: 300,
    audioOffsetFrame: 0,
    volume: 0.8,
    fadeInFrames: 30,
    fadeOutFrames: 60
  };
  assert.equal(run(clip, 100).volume, 0);
  assert.equal(run(clip, 130).volume, 0.8);
  assert.equal(run(clip, 270).volume, 0.4);
  assert.equal(run(clip, 300).active, false);
});

test('YouTube audio clips use the official embedded player and metadata-only handoff', () => {
  assert.match(html, /function consumeYouTubeAudioHandoff\(\)/);
  assert.match(html, /function addYouTubeAudioTrack\(payload\)/);
  assert.match(html, /youtube-audio-clip/);
  assert.match(html, /youtubeAudioPlayerMount/);
  assert.match(html, /youtubePlayer\.setVolume/);
  assert.match(html, /youtubePlayer\.seekTo/);
  assert.match(html, /không được ghi vào video xuất cuối/i);
  assert.match(html, /o\.youtubeVideoId\)return null/);
});

test('editor inline JavaScript parses after YouTube track integration', () => {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotThrow(() => new vm.Script(html.slice(start + 8, end)));
});
