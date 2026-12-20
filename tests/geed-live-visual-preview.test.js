'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const bridge = fs.readFileSync(path.join(root, 'lib', 'mcp-editor-bridge.js'), 'utf8');
const mcp = fs.readFileSync(path.join(root, 'supabase', 'functions', 'geed-mcp', 'index.ts'), 'utf8');
const docs = fs.readFileSync(path.join(root, 'docs', 'GEED-MCP-CONNECTOR.md'), 'utf8');

test('GEED visual sharing requires an explicit browser screen-capture gesture', () => {
  assert.match(bridge, /navigator\.mediaDevices\.getDisplayMedia/);
  assert.match(bridge, /preferCurrentTab:\s*true/);
  assert.match(bridge, /start\.addEventListener\("click"/);
  assert.match(bridge, /stopButton\.addEventListener\("click"/);
});

test('visual frames are captured on demand, bounded and returned as JPEG', () => {
  assert.match(bridge, /command\.tool === "captureEditorFrame"/);
  assert.match(bridge, /const MAX_FRAME_BYTES = 180 \* 1024/);
  assert.match(bridge, /canvas\.toBlob\(resolve, "image\/jpeg", quality\)/);
  assert.match(mcp, /"get_editor_visual_preview"/);
  assert.match(mcp, /type: "image" as const/);
  assert.match(mcp, /frame\.data\.length > 250_000/);
});

test('visual frame command rows are deleted after MCP delivery', () => {
  assert.match(mcp, /\.from\("mcp_editor_commands"\)\s*\.delete\(\)/);
  assert.match(mcp, /expires_at: new Date\(Date\.now\(\) \+ 90_000\)/);
  assert.match(docs, /No image file is written to local disk/);
});

test('the visual preview is not stored in browser local or session storage', () => {
  assert.doesNotMatch(bridge, /localStorage\s*\./);
  assert.doesNotMatch(bridge, /sessionStorage\s*\./);
});


test('live sharing controls default to a compact accessible panel', () => {
  assert.match(bridge, /let screenShareCollapsed = true/);
  assert.match(bridge, /aria-expanded/);
  assert.match(bridge, /screenShareCollapsed \? "Mở" : "Thu gọn"/);
  assert.match(bridge, /screenShareStopButton\.hidden = screenShareCollapsed \|\| !active/);
  assert.match(bridge, /toggle\.addEventListener\("click"/);
});
