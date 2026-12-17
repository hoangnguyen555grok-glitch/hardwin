'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('parses standard YouTube watch links', async () => {
  const { parseYouTubeLink } = await import('../lib/music-library.mjs');
  assert.deepEqual(parseYouTubeLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s'), {
    videoId: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  });
});

test('parses short, Shorts, and YouTube Music links', async () => {
  const { parseYouTubeLink } = await import('../lib/music-library.mjs');
  assert.equal(parseYouTubeLink('https://youtu.be/dQw4w9WgXcQ?si=abc').videoId, 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeLink('https://www.youtube.com/shorts/dQw4w9WgXcQ').videoId, 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ').videoId, 'dQw4w9WgXcQ');
});

test('rejects non-YouTube, insecure, and malformed video links', async () => {
  const { parseYouTubeLink } = await import('../lib/music-library.mjs');
  assert.throws(() => parseYouTubeLink('https://example.com/watch?v=dQw4w9WgXcQ'), /YouTube/);
  assert.throws(() => parseYouTubeLink('http://youtube.com/watch?v=dQw4w9WgXcQ'), /HTTPS/);
  assert.throws(() => parseYouTubeLink('https://youtube.com/watch?v=bad'), /mã video/);
  assert.throws(() => parseYouTubeLink('not a URL'), /định dạng/);
});

test('music workspace previews YouTube links and offers metadata-only transfer to Edit', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'audio.html'), 'utf8');
  assert.match(html, /id="musicYoutubeUrl"/);
  assert.match(html, /id="musicPreviewFrame"/);
  assert.match(html, /id="musicTrackList"/);
  assert.match(html, /Không cần kho lưu nhạc riêng/);
  assert.match(html, /music-library\.mjs/);
  const module = fs.readFileSync(path.join(__dirname, '..', 'lib', 'music-library.mjs'), 'utf8');
  assert.match(module, /Đưa vào Edit/);
  assert.match(module, /geedYoutubeAudioHandoff/);
  assert.ok(module.includes('sessionStorage.setItem'));
  assert.ok(module.includes('window.location.assign'));
});
