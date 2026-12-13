'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const access = require('../lib/operator-access');
const handler = require('../api/operator/access');

const USER_ID = 'f410290d-e515-4e27-b13c-bb80354debdf';
const PASSWORD = 'operator-test-password-only';
const salt = crypto.randomBytes(16);
const key = crypto.scryptSync(PASSWORD, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const b64url = value => Buffer.from(value).toString('base64url');
const TEST_HASH = 'scrypt$16384$8$1$' + b64url(salt) + '$' + b64url(key);
const ENV = {
  GEED_OPERATOR_CODE_HASH: TEST_HASH,
  GEED_OPERATOR_SESSION_SECRET: 'unit-test-session-secret-at-least-32-bytes-long',
  GEED_OPERATOR_USER_ID: USER_ID,
  GEED_OPERATOR_USER_EMAIL: 'owner@example.com'
};
const ENV_KEYS = Object.keys(ENV);

async function withEnv(action) {
  const previous = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(ENV)) process.env[key] = value;
  try { return await action(); }
  finally {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

function responseMock() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(value) { this.body = JSON.parse(value); }
  };
}

function request(method, body, cookie, ip = '203.0.113.44') {
  return {
    method,
    body,
    headers: {
      host: 'geed-hardwin.vercel.app',
      origin: 'https://geed-hardwin.vercel.app',
      'x-forwarded-for': ip,
      ...(cookie ? { cookie } : {})
    }
  };
}

test('operator code uses salted scrypt verification and rejects malformed hashes', () => {
  assert.equal(access.verifyAccessCode(PASSWORD, TEST_HASH), true);
  assert.equal(access.verifyAccessCode('wrong-password', TEST_HASH), false);
  assert.equal(access.verifyAccessCode(PASSWORD, 'plain$secret'), false);
  assert.equal(access.verifyAccessCode(PASSWORD, 'scrypt$999999$8$1$a$b'), false);
});

test('operator session cookie is signed, HttpOnly, Secure, SameSite Strict and expires', () => {
  const now = Date.now();
  const cookie = access.issueOperatorCookie(USER_ID, ENV.GEED_OPERATOR_SESSION_SECRET, now);
  assert.match(cookie, /^geed_operator=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  const rawCookie = cookie.split(';')[0];
  const req = { headers: { cookie: rawCookie } };
  const session = access.readOperatorSession(req, ENV, now + 1000);
  assert.equal(session.userId, USER_ID);
  assert.equal(session.email, 'owner@example.com');
  assert.equal(session.expiresAt, Math.floor(now / 1000) + access.SESSION_TTL_SECONDS);
  assert.equal(access.getOperatorUser(req, ENV).operator, true);
  assert.equal(access.readOperatorSession(req, ENV, now + (access.SESSION_TTL_SECONDS + 1) * 1000), null);
  const tampered = rawCookie.slice(0, -1) + (rawCookie.endsWith('A') ? 'B' : 'A');
  assert.equal(access.readOperatorSession({ headers: { cookie: tampered } }, ENV, now), null);
});

test('unlock endpoint rejects cross-origin attempts and unlocks a valid same-origin request', async () => {
  await withEnv(async () => {
    const badOriginResponse = responseMock();
    await handler({
      method: 'POST',
      headers: { host: 'geed-hardwin.vercel.app', origin: 'https://attacker.example', 'x-forwarded-for': '203.0.113.50' },
      body: { action: 'unlock', code: PASSWORD }
    }, badOriginResponse);
    assert.equal(badOriginResponse.statusCode, 403);
    assert.equal(badOriginResponse.body.code, 'ORIGIN_REJECTED');

    const unlockResponse = responseMock();
    await handler(request('POST', { action: 'unlock', code: PASSWORD }, null, '203.0.113.51'), unlockResponse);
    assert.equal(unlockResponse.statusCode, 200);
    assert.equal(unlockResponse.body.authenticated, true);
    assert.match(unlockResponse.headers['set-cookie'], /HttpOnly/);

    const cookie = unlockResponse.headers['set-cookie'].split(';')[0];
    const statusResponse = responseMock();
    await handler(request('GET', null, cookie), statusResponse);
    assert.equal(statusResponse.statusCode, 200);
    assert.equal(statusResponse.body.authenticated, true);
    assert.equal(statusResponse.body.userId, USER_ID);

    const logoutResponse = responseMock();
    await handler(request('POST', { action: 'logout' }, cookie), logoutResponse);
    assert.equal(logoutResponse.statusCode, 200);
    assert.match(logoutResponse.headers['set-cookie'], /Max-Age=0/);
  });
});

test('unlock endpoint rejects wrong codes and malformed requests', async () => {
  await withEnv(async () => {
    const wrong = responseMock();
    await handler(request('POST', { action: 'unlock', code: 'not-the-secret' }, null, '203.0.113.60'), wrong);
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.body.code, 'INVALID_ACCESS_CODE');

    const malformed = responseMock();
    await handler(request('POST', { action: 'other' }, null, '203.0.113.61'), malformed);
    assert.equal(malformed.statusCode, 400);
  });
});


test('Notion materials page accepts the operator cookie without requiring Google bearer auth', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../lib/material-library.js'), 'utf8');
  assert.match(source, /const operatorReady = await window\.GeedHardwinAuth\?\.isOperatorAuthenticated\?\.\(\)/);
  assert.match(source, /if \(operatorReady\) return \{\}/);
  assert.match(source, /authorization: "Bearer " \+ token/);
});

test('unlock throttling allows five attempts and blocks the next one within the window', () => {
  const req = { headers: { 'x-forwarded-for': '203.0.113.77' } };
  for (let i = 0; i < 5; i += 1) assert.equal(access.allowUnlockAttempt(req, 10_000 + i).allowed, true);
  const blocked = access.allowUnlockAttempt(req, 10_010);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);
});
