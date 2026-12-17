'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { youtubeVideoId, normalizeDirectAudioUrl } = require('../lib/music-links.mjs');

test('recognizes common YouTube URL formats without treating other domains as YouTube', () => {
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=42'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(youtubeVideoId('https://youtube.com/watch?v=not-an-id'), null);
});

test('accepts public HTTPS direct-audio URLs without requiring a local media copy', () => {
  assert.equal(normalizeDirectAudioUrl('https://cdn.example.com/music/song.mp3?token=abc'), 'https://cdn.example.com/music/song.mp3?token=abc');
  assert.equal(normalizeDirectAudioUrl('https://cdn.example.com/audio/track.m4a#fragment'), 'https://cdn.example.com/audio/track.m4a');
});

test('rejects non-HTTPS, credentialed, localhost and literal-IP audio sources', () => {
  for (const value of [
    'http://cdn.example.com/song.mp3',
    'https://user:pass@cdn.example.com/song.mp3',
    'https://localhost/song.mp3',
    'https://127.0.0.1/song.mp3',
    'https://audio.local/song.mp3'
  ]) assert.throws(() => normalizeDirectAudioUrl(value));
});
