'use strict';

const crypto = require('node:crypto');

const COOKIE_NAME = 'geed_operator';
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unlockAttempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function encode(value) {
  return Buffer.from(value).toString('base64url');
}

function safeEqual(left, right) {
  const a = Buffer.isBuffer(left) ? left : Buffer.from(String(left || ''));
  const b = Buffer.isBuffer(right) ? right : Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function operatorConfig(env = process.env) {
  const codeHash = String(env.GEED_OPERATOR_CODE_HASH || '').trim();
  const sessionSecret = String(env.GEED_OPERATOR_SESSION_SECRET || '').trim();
  const userId = String(env.GEED_OPERATOR_USER_ID || '').trim();
  const email = String(env.GEED_OPERATOR_USER_EMAIL || '').trim().toLowerCase();
  if (!codeHash || sessionSecret.length < 32 || !UUID_RE.test(userId) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { codeHash, sessionSecret, userId, email };
}

function verifyAccessCode(code, encodedHash) {
  if (typeof code !== 'string' || !code || code.length > 512) return false;
  const parts = String(encodedHash || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  if (n !== 16384 || r !== 8 || p !== 1) return false;
  let salt, expected;
  try {
    salt = Buffer.from(parts[4], 'base64url');
    expected = Buffer.from(parts[5], 'base64url');
  } catch { return false; }
  if (salt.length < 16 || salt.length > 64 || expected.length !== 64) return false;
  try {
    const actual = crypto.scryptSync(code, salt, expected.length, {
      N: n, r, p, maxmem: 64 * 1024 * 1024
    });
    return safeEqual(actual, expected);
  } catch {
    return false;
  }
}

function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

function signPayload(payload, secret) {
  const body = encode(JSON.stringify(payload));
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + signature;
}

function issueOperatorCookie(userId, secret, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  const payload = {
    sub: userId,
    iat: issuedAt,
    exp: issuedAt + SESSION_TTL_SECONDS,
    nonce: crypto.randomBytes(16).toString('base64url')
  };
  const value = signPayload(payload, secret);
  return COOKIE_NAME + '=' + value +
    '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + SESSION_TTL_SECONDS;
}

function clearOperatorCookie() {
  return COOKIE_NAME + '=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0';
}

function readOperatorSession(req, env = process.env, now = Date.now()) {
  const config = operatorConfig(env);
  if (!config) return null;
  const token = parseCookies(req?.headers?.cookie)[COOKIE_NAME];
  if (!token || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac('sha256', config.sessionSecret)
    .update(parts[0]).digest('base64url');
  if (!safeEqual(parts[1], expected)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch { return null; }
  const current = Math.floor(now / 1000);
  if (!payload || payload.sub !== config.userId ||
      !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp) ||
      payload.iat > current + 30 || payload.exp <= current ||
      payload.exp - payload.iat > SESSION_TTL_SECONDS ||
      typeof payload.nonce !== 'string' || payload.nonce.length < 16) return null;
  return { userId: config.userId, email: config.email, expiresAt: payload.exp };
}

function getOperatorUser(req, env = process.env) {
  const session = readOperatorSession(req, env);
  if (!session) return null;
  return {
    id: session.userId,
    email: session.email,
    operator: true,
    operatorSessionExpiresAt: session.expiresAt
  };
}

function requestHost(req) {
  const forwarded = req?.headers?.['x-forwarded-host'];
  const host = forwarded || req?.headers?.host || '';
  return String(host).split(',')[0].trim().toLowerCase();
}

function isSameOriginRequest(req) {
  const rawOrigin = req?.headers?.origin;
  const host = requestHost(req);
  if (typeof rawOrigin !== 'string' || !host) return false;
  try {
    const origin = new URL(rawOrigin);
    return origin.protocol === 'https:' && origin.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function clientKey(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  const address = (typeof forwarded === 'string' ? forwarded.split(',')[0] : '') ||
    req?.socket?.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(String(address)).digest('hex');
}

function allowUnlockAttempt(req, now = Date.now()) {
  const key = clientKey(req);
  const current = unlockAttempts.get(key);
  if (!current || current.resetAt <= now) {
    unlockAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true, remaining: MAX_ATTEMPTS - 1 };
  }
  if (current.count >= MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
  }
  current.count += 1;
  return { allowed: true, remaining: MAX_ATTEMPTS - current.count };
}

function clearUnlockAttempts(req) {
  unlockAttempts.delete(clientKey(req));
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_SECONDS,
  operatorConfig,
  verifyAccessCode,
  parseCookies,
  issueOperatorCookie,
  clearOperatorCookie,
  readOperatorSession,
  getOperatorUser,
  isSameOriginRequest,
  allowUnlockAttempt,
  clearUnlockAttempts,
  _test: { safeEqual, signPayload, clientKey, unlockAttempts, WINDOW_MS, MAX_ATTEMPTS }
};
