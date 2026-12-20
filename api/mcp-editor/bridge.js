'use strict';

const { readOperatorSession, isSameOriginRequest } = require('../../lib/operator-access');

const SUPABASE_URL = String(process.env.GEED_SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = String(process.env.GEED_SUPABASE_SERVICE_ROLE_KEY || '');

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store, max-age=0');
  res.setHeader('pragma', 'no-cache');
  res.setHeader('vary', 'Cookie, Origin');
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body;
  if (typeof req.body === 'string' && req.body.length <= 320 * 1024) {
    try {
      const value = JSON.parse(req.body);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  return {};
}

function validUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function db(path, init = {}) {
  const response = await fetch(SUPABASE_URL + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      authorization: 'Bearer ' + SERVICE_KEY,
      accept: 'application/json',
      ...(init.headers || {})
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(10000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.message || payload?.hint || 'Không thể kết nối cầu nối GEED.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return send(res, 405, { error: 'Method not allowed.' });
  }
  if (!isSameOriginRequest(req)) {
    return send(res, 403, { error: 'Yêu cầu không cùng nguồn gốc.' });
  }
  const session = readOperatorSession(req);
  if (!session) return send(res, 401, { error: 'Phiên điều khiển riêng đã hết hạn hoặc chưa mở khóa.' });
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return send(res, 503, { error: 'Cầu nối phiên điều khiển chưa được cấu hình trên máy chủ.' });
  }

  const body = readBody(req);
  const action = body.action;
  const sessionId = body.sessionId;
  if (!validUuid(sessionId)) return send(res, 400, { error: 'Mã phiên không hợp lệ.' });

  try {
    if (action === 'register') {
      const editorState = body.editorState && typeof body.editorState === 'object' && !Array.isArray(body.editorState)
        ? body.editorState : {};
      const rows = await db('mcp_editor_sessions?on_conflict=session_id', {
        method: 'POST',
        headers: { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          session_id: sessionId,
          user_id: session.userId,
          editor_state: editorState,
          last_seen_at: new Date().toISOString()
        })
      });
      return send(res, 200, { ok: true, registered: Array.isArray(rows) ? rows.length === 1 : true });
    }

    if (action === 'heartbeat') {
      const editorState = body.editorState && typeof body.editorState === 'object' && !Array.isArray(body.editorState)
        ? body.editorState : {};
      await db('mcp_editor_sessions?session_id=eq.' + sessionId + '&user_id=eq.' + session.userId, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', prefer: 'return=minimal' },
        body: JSON.stringify({ editor_state: editorState, last_seen_at: new Date().toISOString() })
      });
      return send(res, 200, { ok: true });
    }

    if (action === 'poll') {
      const now = new Date().toISOString();
      const rows = await db('mcp_editor_commands?select=id,tool,arguments,status,created_at,expires_at&session_id=eq.' +
        sessionId + '&user_id=eq.' + session.userId + '&status=eq.queued&or=(expires_at.is.null,expires_at.gt.' +
        encodeURIComponent(now) + ')&order=created_at.asc&limit=1');
      const command = Array.isArray(rows) ? rows[0] : null;
      if (!command) return send(res, 200, { command: null });
      const claimed = await db('mcp_editor_commands?id=eq.' + command.id + '&session_id=eq.' +
        sessionId + '&user_id=eq.' + session.userId + '&status=eq.queued', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', prefer: 'return=representation' },
        body: JSON.stringify({ status: 'running', updated_at: new Date().toISOString() })
      });
      return send(res, 200, { command: Array.isArray(claimed) && claimed.length === 1 ? command : null });
    }

    if (action === 'complete') {
      const commandId = body.commandId;
      const status = body.status;
      if (!validUuid(commandId) || !['succeeded', 'failed', 'cancelled'].includes(status)) {
        return send(res, 400, { error: 'Kết quả lệnh không hợp lệ.' });
      }
      const fields = { status, updated_at: new Date().toISOString() };
      if (status === 'failed') fields.error = String(body.error || 'Editor action failed').slice(0, 1900);
      else if (body.result && typeof body.result === 'object' && !Array.isArray(body.result)) fields.result = body.result;
      await db('mcp_editor_commands?id=eq.' + commandId + '&session_id=eq.' +
        sessionId + '&user_id=eq.' + session.userId, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', prefer: 'return=minimal' },
        body: JSON.stringify(fields)
      });
      return send(res, 200, { ok: true });
    }

    return send(res, 400, { error: 'Thao tác cầu nối không được hỗ trợ.' });
  } catch (error) {
    return send(res, Number(error.status) || 502, { error: String(error.message || error).slice(0, 500) });
  }
};

module.exports._test = { readBody, validUuid };
