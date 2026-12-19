'use strict';

const STATIC_CATALOG = require('../assets/community-library.json');

const SERVER_INFO = Object.freeze({
  name: 'geed-studio-connector',
  title: 'GEED Studio Connector',
  version: '0.1.0'
});
const PROTOCOL_VERSIONS = new Set(['2025-03-26', '2025-06-18', '2025-11-25']);
const ALLOWED_ORIGINS = new Set([
  'https://chatgpt.com',
  'https://chat.openai.com',
  'https://geed-hardwin.vercel.app'
]);
const CATEGORIES = new Set(['backgrounds', 'characters', 'props', 'audio', 'effects', 'fonts']);
const ASSET_CACHE_TTL_MS = 30 * 1000;
let cachedCommunityAssets = null;
let cachedCommunityAssetsAt = 0;

const TOOLS = Object.freeze([
  {
    name: 'get_geed_status',
    title: 'Get GEED Studio status',
    description: 'Use this first when checking whether GEED Studio is reachable and what its current public capabilities are. Read-only; does not access a user project or account.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'search_community_assets',
    title: 'Search public GEED assets',
    description: 'Use when the user wants to find public animation materials in the GEED community library. Searches only published community assets and never returns private account materials. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to match in the asset title, description, tags, or creator.' },
        category: { type: 'string', enum: [...CATEGORIES], description: 'Optional category filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum number of matches. Defaults to 10.' }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'get_community_asset',
    title: 'Get a public GEED asset',
    description: 'Use when the user provides an asset ID or wants details for one item found in the public GEED community library. Returns public metadata and only public URLs. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        asset_id: { type: 'string', minLength: 1, maxLength: 100, description: 'Exact ID of a public community asset.' }
      },
      required: ['asset_id'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
]);

function send(res, status, payload, origin) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('vary', 'Origin');
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type, accept, mcp-protocol-version');
  }
  res.end(payload === null ? '' : JSON.stringify(payload));
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body;
  if (typeof req.body === 'string' && req.body.length <= 128 * 1024) {
    try { return JSON.parse(req.body); } catch { return null; }
  }
  return null;
}

function validOrigin(origin) {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.origin === origin && ALLOWED_ORIGINS.has(parsed.origin);
  } catch {
    return false;
  }
}

function normalizeAsset(asset) {
  if (!asset || typeof asset !== 'object' || asset.status !== 'published' || asset.metadataOnly === true) {
    // Metadata-only items may be discoverable but must not expose a source or media URL.
    if (!asset || typeof asset !== 'object' || asset.status !== 'published') return null;
  }
  return {
    id: String(asset.id || ''),
    title: String(asset.title || '').slice(0, 160),
    category: CATEGORIES.has(asset.category) ? asset.category : 'props',
    mediaType: String(asset.mediaType || 'image'),
    description: String(asset.description || '').slice(0, 600),
    tags: Array.isArray(asset.tags) ? asset.tags.slice(0, 12).map(x => String(x).slice(0, 60)) : [],
    author: String(asset.author || asset.attribution || 'Geed community').slice(0, 100),
    license: String(asset.license || 'Chưa xác định').slice(0, 100),
    url: asset.metadataOnly === true ? null : safeHttpsUrl(asset.url),
    thumbnailUrl: asset.metadataOnly === true ? null : safeHttpsUrl(asset.thumbnailUrl),
    supportsEditor: asset.metadataOnly === true ? false : asset.supportsEditor === true,
    metadataOnly: asset.metadataOnly === true
  };
}

function isPrivateOrReservedHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test')) return true;
  if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) return true;
  const parts = host.split('.');
  const ipv4 = parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part));
  if (!ipv4) return false;
  const octets = parts.map(Number);
  if (octets.some(value => value > 255)) return true;
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19));
}

function safeHttpsUrl(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || isPrivateOrReservedHost(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

async function loadCommunityAssets() {
  const now = Date.now();
  if (cachedCommunityAssets && now - cachedCommunityAssetsAt < ASSET_CACHE_TTL_MS) {
    return cachedCommunityAssets;
  }
  let dynamicAssets = [];
  try {
    const response = await fetch('https://geed-hardwin.vercel.app/api/community-assets', {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(7000)
    });
    if (response.ok) {
      const payload = await response.json();
      if (Array.isArray(payload.assets)) dynamicAssets = payload.assets;
    }
  } catch {
    // Keep the public, version-controlled catalog available if Notion is temporarily unavailable.
  }

  const merged = new Map();
  for (const item of [...(Array.isArray(STATIC_CATALOG.assets) ? STATIC_CATALOG.assets : []), ...dynamicAssets]) {
    const asset = normalizeAsset(item);
    if (asset && asset.id) merged.set(asset.id, asset);
  }
  cachedCommunityAssets = [...merged.values()];
  cachedCommunityAssetsAt = now;
  return cachedCommunityAssets;
}

function statusResult() {
  return {
    name: 'GEED Studio',
    website: 'https://geed-hardwin.vercel.app/',
    editorVersion: '1.29',
    connector: 'available',
    access: 'anonymous read-only',
    publicTools: ['get_geed_status', 'search_community_assets', 'get_community_asset'],
    publicLibrary: 'published community assets only',
    privacy: 'No access to private account materials, user projects, editor sessions, or account data.',
    writeActions: 'not enabled'
  };
}

async function callTool(name, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Tool arguments must be a JSON object.');
  }
  if (name === 'get_geed_status') return statusResult();

  if (name === 'search_community_assets') {
    const query = typeof args.query === 'string' ? args.query.trim().toLocaleLowerCase() : '';
    const category = args.category || '';
    if (category && !CATEGORIES.has(category)) throw new Error('Unsupported asset category.');
    const limit = Number.isInteger(args.limit) ? Math.max(1, Math.min(20, args.limit)) : 10;
    const assets = await loadCommunityAssets();
    const matches = assets.filter(asset => {
      if (category && asset.category !== category) return false;
      if (!query) return true;
      const haystack = [asset.title, asset.description, asset.author, ...asset.tags].join(' ').toLocaleLowerCase();
      return haystack.includes(query);
    });
    return { total: matches.length, assets: matches.slice(0, limit) };
  }

  if (name === 'get_community_asset') {
    const id = typeof args.asset_id === 'string' ? args.asset_id.trim() : '';
    if (!id || id.length > 100) throw new Error('A valid asset_id is required.');
    const assets = await loadCommunityAssets();
    const asset = assets.find(item => item.id === id);
    if (!asset) throw new Error('Public community asset not found.');
    return asset;
  }

  throw new Error('Unknown tool: ' + String(name || ''));
}

function toolResult(value) {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
    isError: false
  };
}

module.exports = async function handler(req, res) {
  const origin = req.headers?.origin || '';
  if (!validOrigin(origin)) {
    return send(res, 403, jsonRpcError(null, -32000, 'Origin not allowed.'), '');
  }

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('allow', 'POST, OPTIONS');
    if (origin) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type, accept, mcp-protocol-version');
      res.setHeader('vary', 'Origin');
    }
    return res.end('');
  }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST, OPTIONS');
    return send(res, 405, { error: 'Method not allowed. Use POST for MCP requests.' }, origin);
  }

  const body = parseBody(req);
  if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string' || Array.isArray(body)) {
    return send(res, 400, jsonRpcError(body?.id, -32700, 'Invalid JSON-RPC request.'), origin);
  }

  const requestedVersion = req.headers?.['mcp-protocol-version'];
  if (requestedVersion && !PROTOCOL_VERSIONS.has(requestedVersion)) {
    return send(res, 400, jsonRpcError(body.id, -32600, 'Unsupported MCP protocol version.'), origin);
  }

  const isNotification = !Object.prototype.hasOwnProperty.call(body, 'id');
  if (isNotification) {
    if (body.method === 'notifications/initialized') {
      return send(res, 202, null, origin);
    }
    return send(res, 202, null, origin);
  }

  try {
    let result;
    switch (body.method) {
      case 'initialize': {
        const clientVersion = body.params?.protocolVersion;
        const version = PROTOCOL_VERSIONS.has(clientVersion) ? clientVersion : '2025-11-25';
        result = {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: 'GEED Studio Connector currently exposes anonymous read-only tools for public community assets. It cannot access private materials, personal projects, account data, or perform edits.'
        };
        break;
      }
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = { tools: TOOLS };
        break;
      case 'tools/call': {
        const name = body.params?.name;
        const args = body.params?.arguments || {};
        try {
          result = toolResult(await callTool(name, args));
        } catch (error) {
          result = {
            content: [{ type: 'text', text: error.message || 'Tool call failed.' }],
            isError: true
          };
        }
        break;
      }
      default:
        return send(res, 200, jsonRpcError(body.id, -32601, 'Method not found.'), origin);
    }
    return send(res, 200, { jsonrpc: '2.0', id: body.id, result }, origin);
  } catch {
    return send(res, 200, jsonRpcError(body.id, -32603, 'Internal server error.'), origin);
  }
};

module.exports._test = {
  SERVER_INFO, PROTOCOL_VERSIONS, TOOLS, parseBody, validOrigin,
  safeHttpsUrl, isPrivateOrReservedHost, normalizeAsset, statusResult, callTool, loadCommunityAssets, resetCache: () => { cachedCommunityAssets = null; cachedCommunityAssetsAt = 0; }
};
