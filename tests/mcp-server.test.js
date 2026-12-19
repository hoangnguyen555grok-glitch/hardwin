'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mcp = require('../api/mcp');
const { TOOLS, validOrigin, normalizeAsset, statusResult, callTool, resetCache } = mcp._test;

function mockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(value = '') { this.body = value; },
    json() { return this.body ? JSON.parse(this.body) : null; }
  };
}

async function invoke(body, headers = {}) {
  const res = mockResponse();
  await mcp({ method: 'POST', headers, body }, res);
  return res;
}

test('GEED MCP exposes only explicitly read-only public tools', () => {
  assert.deepEqual(TOOLS.map(tool => tool.name), [
    'get_geed_status', 'search_community_assets', 'get_community_asset'
  ]);
  for (const tool of TOOLS) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
  }
  assert.equal(statusResult().access, 'anonymous read-only');
  assert.equal(statusResult().writeActions, 'not enabled');
});

test('MCP Origin validation allows only exact trusted origins', () => {
  assert.equal(validOrigin(''), true);
  assert.equal(validOrigin('https://chatgpt.com'), true);
  assert.equal(validOrigin('https://geed-hardwin.vercel.app'), true);
  assert.equal(validOrigin('https://evil.example'), false);
  assert.equal(validOrigin('https://chatgpt.com.attacker.example'), false);
  assert.equal(validOrigin('https://chatgpt.com/path'), false);
});

test('public asset normalization rejects non-published entries and unsafe media URLs', () => {
  assert.equal(normalizeAsset({ id: 'draft', status: 'pending' }), null);
  const asset = normalizeAsset({
    id: 'safe-1', status: 'published', title: 'Public item', category: 'characters',
    url: 'https://127.0.0.1/private.png',
    thumbnailUrl: 'https://cdn.example.com/preview.png',
    supportsEditor: true
  });
  assert.equal(asset.url, null);
  assert.equal(asset.thumbnailUrl, 'https://cdn.example.com/preview.png');
  assert.equal(asset.supportsEditor, true);

  const privateMetadata = normalizeAsset({
    id: 'meta-1', status: 'published', metadataOnly: true,
    url: 'https://private.example.com/file.png',
    thumbnailUrl: 'https://private.example.com/preview.png'
  });
  assert.equal(privateMetadata.url, null);
  assert.equal(privateMetadata.thumbnailUrl, null);
  assert.equal(privateMetadata.supportsEditor, false);
});

test('MCP initialize negotiates a supported protocol version', async () => {
  const res = await invoke({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
  });
  assert.equal(res.statusCode, 200);
  const payload = res.json();
  assert.equal(payload.result.protocolVersion, '2025-11-25');
  assert.equal(payload.result.serverInfo.name, 'geed-studio-connector');
  assert.ok(payload.result.capabilities.tools);
});

test('MCP tools/list returns the read-only GEED tool catalogue', async () => {
  const res = await invoke({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().result.tools.map(tool => tool.name), TOOLS.map(tool => tool.name));
});

test('MCP tools/call returns GEED status without exposing private account data', async () => {
  const res = await invoke({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'get_geed_status', arguments: {} }
  });
  const result = res.json().result;
  assert.equal(result.structuredContent.name, 'GEED Studio');
  assert.match(result.structuredContent.privacy, /No access to private account materials/);
  assert.equal(result.structuredContent.writeActions, 'not enabled');
});

test('MCP rejects untrusted Origin and malformed requests', async () => {
  const blocked = await invoke({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, { origin: 'https://evil.example' });
  assert.equal(blocked.statusCode, 403);
  const invalid = await invoke({ jsonrpc: '1.0', id: 5, method: 'tools/list' });
  assert.equal(invalid.statusCode, 400);
});

test('public community search returns only published static assets and respects filters', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 503 });
  resetCache();
  try {
    const result = await callTool('search_community_assets', {
      query: 'rừng', category: 'backgrounds', limit: 5
    });
    assert.ok(result.total >= 1);
    assert.ok(result.assets.some(asset => asset.id === 'bg-forest-01'));
    assert.ok(result.assets.every(asset => asset.category === 'backgrounds'));
    assert.ok(result.assets.every(asset => asset.metadataOnly === false));
  } finally {
    global.fetch = originalFetch;
    resetCache();
  }
});
