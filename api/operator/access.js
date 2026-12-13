'use strict';

const {
  operatorConfig,
  verifyAccessCode,
  issueOperatorCookie,
  clearOperatorCookie,
  readOperatorSession,
  isSameOriginRequest,
  allowUnlockAttempt,
  clearUnlockAttempts
} = require('../../lib/operator-access');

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
  if (typeof req.body === 'string' && req.body.length <= 2048) {
    try {
      const value = JSON.parse(req.body);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  return {};
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const session = readOperatorSession(req);
    return send(res, 200, session
      ? { enabled: true, authenticated: true, userId: session.userId, expiresAt: session.expiresAt }
      : { enabled: Boolean(operatorConfig()), authenticated: false });
  }

  if (req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  if (!isSameOriginRequest(req)) {
    return send(res, 403, { error: 'Yêu cầu không cùng nguồn gốc.', code: 'ORIGIN_REJECTED' });
  }

  const body = readBody(req);
  if (body.action === 'logout') {
    res.setHeader('set-cookie', clearOperatorCookie());
    return send(res, 200, { ok: true, authenticated: false });
  }

  if (body.action !== 'unlock') {
    return send(res, 400, { error: 'Yêu cầu không hợp lệ.' });
  }

  const config = operatorConfig();
  if (!config) {
    return send(res, 503, { error: 'Phiên điều khiển chưa được cấu hình trên máy chủ.', code: 'OPERATOR_NOT_CONFIGURED' });
  }

  const attempt = allowUnlockAttempt(req);
  if (!attempt.allowed) {
    res.setHeader('retry-after', String(attempt.retryAfterSeconds));
    return send(res, 429, { error: 'Đã thử quá nhiều lần. Hãy thử lại sau.', code: 'TOO_MANY_ATTEMPTS' });
  }

  const code = typeof body.code === 'string' ? body.code : '';
  if (!verifyAccessCode(code, config.codeHash)) {
    return send(res, 401, { error: 'Mã truy cập không chính xác.', code: 'INVALID_ACCESS_CODE' });
  }

  clearUnlockAttempts(req);
  res.setHeader('set-cookie', issueOperatorCookie(config.userId, config.sessionSecret));
  return send(res, 200, { ok: true, authenticated: true, expiresIn: 8 * 60 * 60 });
};

module.exports._test = { readBody };
