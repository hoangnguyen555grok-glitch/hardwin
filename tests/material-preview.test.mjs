'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { getMaterialPreviewKind } from '../lib/material-preview.mjs';

test('shows remote cover thumbnails for FLA and MOHO materials classified as Khác', () => {
  assert.equal(getMaterialPreviewKind({
    type: 'Khác',
    format: '.fla (Adobe Animate)',
    previewUrl: 'https://hoathinhgau.com/cdn/images/material/cover-material/20250804-1-37cc359b.jpg'
  }), 'image');

  assert.equal(getMaterialPreviewKind({
    type: 'Khác',
    format: '.moho (Moho Pro)',
    previewUrl: 'https://cdn.example.com/previews/character.webp?width=480'
  }), 'image');
});

test('recognizes image preview extensions even when the URL has query parameters', () => {
  assert.equal(getMaterialPreviewKind({
    type: 'Video',
    previewUrl: 'https://cdn.example.com/cover.gif?token=abc'
  }), 'image');
});

test('preserves video and audio previews based on their actual file extensions', () => {
  assert.equal(getMaterialPreviewKind({
    type: 'Khác',
    previewUrl: 'https://cdn.example.com/demo.webm'
  }), 'video');
  assert.equal(getMaterialPreviewKind({
    type: 'Khác',
    previewUrl: 'https://cdn.example.com/sample.mp3'
  }), 'audio');
});

test('uses the Notion material type when an external preview has no file extension', () => {
  assert.equal(getMaterialPreviewKind({
    type: 'Hình ảnh',
    previewUrl: 'https://cdn.example.com/preview'
  }), 'image');
  assert.equal(getMaterialPreviewKind({
    type: 'Âm thanh',
    fileUrl: 'https://cdn.example.com/stream'
  }), 'audio');
});

test('does not guess an image preview from an original archive or project file URL', () => {
  assert.equal(getMaterialPreviewKind({
    type: 'Khác',
    fileUrl: 'https://cdn.example.com/project.fla'
  }), null);
});


test('accepts extensionless preview and direct-download links as image candidates', () => {
  assert.equal(getMaterialPreviewKind({
    type: 'Khác',
    previewUrl: 'https://cdn.example.com/material/preview?id=123'
  }), 'image');
  assert.equal(getMaterialPreviewKind({
    type: 'Khác',
    fileUrl: 'https://cdn.example.com/material/download?id=123'
  }), 'image');
});

test('does not offer native project files or archives as stage images', () => {
  for (const extension of ['fla', 'moho', 'zip', 'rar', '7z', 'psd', 'pdf']) {
    assert.equal(getMaterialPreviewKind({
      type: 'Khác',
      fileUrl: 'https://cdn.example.com/material/source.' + extension
    }), null);
  }
});
