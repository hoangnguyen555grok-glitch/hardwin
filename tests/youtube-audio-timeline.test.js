'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function loadPlaybackPosition() {
  const start = html.indexOf('function youtubeAudioPlaybackPosition(');
  const end = html.indexOf('\nasync function captureYouTubeTabAudio(', start);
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

test('YouTube audio clips use the embedded player, timeline controls, and metadata-only handoff', () => {
  assert.match(html, /function consumeYouTubeAudioHandoff\(\)/);
  assert.match(html, /function addYouTubeAudioTrack\(payload\)/);
  assert.match(html, /youtube-audio-clip/);
  assert.match(html, /youtubeAudioPlayerMount/);
  assert.match(html, /youtubePlayer\.setVolume/);
  assert.match(html, /youtubePlayer\.seekTo/);
  assert.match(html, /o\.youtubeVideoId\)return null/);
});

test('selected audio clip editor is moved to the top of the properties inspector', () => {
  assert.ok(html.includes("const audioEditorPanel=box.querySelector('.audio-edit-panel');"));
  assert.ok(html.includes("selectedObjectName.insertAdjacentElement('afterend',audioEditorPanel)"));
  assert.ok(html.includes("box.scrollTop=0;"));
});

function loadTabCaptureHelper(options = {}) {
  const start = html.indexOf('async function captureYouTubeTabAudio()');
  const end = html.indexOf('\nfunction handleYouTubeAudioPlayerState(', start);
  assert.ok(start >= 0 && end > start, 'YouTube tab-audio capture helper exists');
  const videoTrack = {
    stopped: false,
    getSettings: () => ({ displaySurface: options.displaySurface || 'browser' }),
    stop() { this.stopped = true; }
  };
  const audioTrack = {
    readyState: 'live',
    stopped: false,
    stop() { this.stopped = true; this.readyState = 'ended'; }
  };
  const tracks = [videoTrack, ...(options.noAudio ? [] : [audioTrack])];
  const stream = {
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => options.noAudio ? [] : [audioTrack],
    getTracks: () => tracks
  };
  let requested = null;
  const context = {
    navigator: {
      mediaDevices: {
        async getDisplayMedia(value) { requested = value; return stream; }
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end) + '\nglobalThis.capture = captureYouTubeTabAudio;', context);
  return { context, stream, videoTrack, audioTrack, getRequested: () => requested };
}

test('YouTube export requests current-tab audio and keeps only the tab audio track', async () => {
  const helper = loadTabCaptureHelper();
  const captured = await helper.context.capture();
  assert.equal(helper.getRequested().preferCurrentTab, true);
  assert.equal(helper.getRequested().video.displaySurface, 'browser');
  assert.equal(helper.getRequested().audio.suppressLocalAudioPlayback, false);
  assert.equal(helper.getRequested().systemAudio, 'exclude');
  assert.equal(helper.videoTrack.stopped, true);
  assert.equal(helper.audioTrack.stopped, false);
  assert.equal(captured.audioTrack, helper.audioTrack);
});

test('YouTube export rejects a tab capture without shared audio and releases its tracks', async () => {
  const helper = loadTabCaptureHelper({ noAudio: true });
  await assert.rejects(helper.context.capture(), /Chia sẻ âm thanh thẻ/);
  assert.equal(helper.videoTrack.stopped, true);
});

test('YouTube export rejects display surfaces other than a browser tab', async () => {
  const helper = loadTabCaptureHelper({ displaySurface: 'monitor' });
  await assert.rejects(helper.context.capture(), /Thẻ Chrome này/);
  assert.equal(helper.videoTrack.stopped, true);
  assert.equal(helper.audioTrack.stopped, true);
});

test('exportVideo mixes the shared tab audio track with the rendered canvas video', () => {
  const start = html.indexOf('async function exportVideo(');
  const end = html.indexOf("$('exportVideo').onclick", start);
  assert.ok(start >= 0 && end > start);
  const exporter = html.slice(start, end);
  assert.match(exporter, /captureYouTubeTabAudio\(\)/);
  assert.match(exporter, /stream\.addTrack\(tabAudioCapture\.audioTrack\)/);
  assert.match(exporter, /youtubeAudioExportActive=true/);
  assert.match(exporter, /audioTracks\.push\(tabAudioCapture\.audioTrack\)/);
  assert.match(html, /if\(!youtubeAudioExportActive\)/);
  assert.match(html, /if\(playing\|\|youtubeAudioExportActive\)syncYouTubeAudioPlayback/);
  assert.doesNotMatch(exporter, /KHÔNG có trong file xuất/);
});

test('YouTube source player stays closed during normal timeline editing and playback', () => {
  const addStart = html.indexOf('function addYouTubeAudioTrack(');
  const addEnd = html.indexOf('async function consumeYouTubeAudioHandoff()', addStart);
  assert.ok(addStart >= 0 && addEnd > addStart);
  const addTrack = html.slice(addStart, addEnd);
  assert.doesNotMatch(addTrack, /showYouTubeAudioDock\(|ensureYouTubeAudioPlayer\(/);

  const syncStart = html.indexOf('function syncYouTubeAudioPlayback(');
  const syncEnd = html.indexOf('function addYouTubeAudioTrack(', syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  const sync = html.slice(syncStart, syncEnd);
  assert.match(sync, /if\(!youtubeAudioExportActive\)/);
  assert.match(sync, /hideYouTubeAudioDock\(\)/);
  assert.match(html, /function ensureYouTubeAudioPlayer\([\s\S]*?showYouTubeAudioDock\(o\)/);
  const exportStart = html.indexOf('async function exportVideo(');
  const exportEnd = html.indexOf("$('exportVideo').onclick", exportStart);
  assert.ok(exportStart >= 0 && exportEnd > exportStart);
  const exporter = html.slice(exportStart, exportEnd);
  assert.match(exporter, /await ensureYouTubeAudioPlayer\(youtubeClips\[0\]\)/);
  assert.match(html, /hideYouTubeAudioDock\(\);sceneIndex=originalScene/);
});

test('editor inline JavaScript parses after YouTube track integration', () => {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotThrow(() => new vm.Script(html.slice(start + 8, end)));
});


test('YouTube source range time helpers parse and format mm:ss values', () => {
  const start = html.indexOf('function formatMediaTime(');
  const end = html.indexOf('function setFrame(', start);
  assert.ok(start >= 0 && end > start, 'source time helpers exist');
  const context = { FPS: 30 };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end) + '\\nglobalThis.fmt=formatMediaTime;globalThis.parse=parseMediaTime;', context);
  assert.equal(context.parse('01:50.00'), 110);
  assert.equal(context.parse('01:55.00') - context.parse('01:50.00'), 5);
  assert.equal(context.fmt(115), '01:55.00');
});

test('timeline zoom and YouTube thumbnail/source-trim controls are present', () => {
  assert.match(html, /id="timelineZoomRange"/);
  assert.match(html, /timelineZoom=Math\.max\(1,Math\.min\(8/);
  assert.match(html, /i\.ytimg\.com\/vi\//);
  assert.match(html, /p_audioSourceStart/);
  assert.match(html, /p_audioSourceEnd/);
  assert.match(html, /audioOffsetFrame=Math\.round\(seconds\*FPS\)/);
  assert.match(html, /không tải tệp nhạc/);
});
