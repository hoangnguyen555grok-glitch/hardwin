'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/ai/status');

function responseMock() {
  return {
    statusCode: 0, headers: {}, body: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(body) { this.body = JSON.parse(body); }
  };
}
function response(status, data) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}
const keys = [
  'GEED_SUPABASE_URL','GEED_SUPABASE_PUBLISHABLE_KEY','GEED_SUPABASE_SERVICE_ROLE_KEY',
  'GEED_AI_PROVIDER_ORDER','GEED_AI_MAX_OUTPUT_TOKENS',
  'GEED_AI_CLOUDFLARE_API_KEY','GEED_AI_CLOUDFLARE_MODEL','GEED_AI_CLOUDFLARE_BASE_URL',
  'GEED_AI_CLOUDFLARE_FREE_TIER_CONFIRMED','GEED_AI_CLOUDFLARE_BILLING_DISABLED',
  'GEED_AI_OPENROUTER_API_KEY','GEED_AI_OPENROUTER_MODEL',
  'GEED_AI_OPENAI_API_KEY','GEED_AI_OPENAI_MODEL','GEED_AI_ALLOW_PAID_PROVIDERS',
  'GEED_AI_DOUBAO_API_KEY','GEED_AI_DOUBAO_MODEL',
  'GEED_AI_DOUBAO_FREE_QUOTA_CONFIRMED','GEED_AI_DOUBAO_BILLING_DISABLED',
  'GEED_AI_GEMINI_API_KEY','GEED_AI_GEMINI_MODEL','GEED_AI_GEMINI_FREE_TIER_CONFIRMED','GEED_AI_GEMINI_BILLING_DISABLED'
];
async function withEnv(values, action) {
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  try {
    for (const key of keys) {
      if (Object.hasOwn(values, key)) process.env[key] = values[key];
      else delete process.env[key];
    }
    return await action();
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
const accountEnv = {
  GEED_SUPABASE_URL: 'https://example.supabase.co',
  GEED_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  GEED_SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-secret'
};

test('AI status requires an authenticated Supabase session', async () => {
  await withEnv(accountEnv, async () => {
    const res = responseMock();
    await handler({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
  });
});

test('AI status reports only active free community providers and never returns credentials', async () => {
  await withEnv({
    ...accountEnv,
    GEED_AI_PROVIDER_ORDER: 'openrouter,cloudflare',
    GEED_AI_OPENROUTER_API_KEY: 'openrouter-private-test-key',
    GEED_AI_OPENROUTER_MODEL: 'openrouter/free',
    GEED_AI_CLOUDFLARE_API_KEY: 'cloudflare-private-test-key',
    GEED_AI_CLOUDFLARE_MODEL: '@cf/test/model',
    GEED_AI_CLOUDFLARE_BASE_URL: 'https://api.cloudflare.com/client/v4/accounts/test/ai/v1',
    GEED_AI_CLOUDFLARE_FREE_TIER_CONFIRMED: 'true',
    GEED_AI_CLOUDFLARE_BILLING_DISABLED: 'true',
    GEED_AI_OPENAI_API_KEY: 'paid-provider-private-test-key',
    GEED_AI_OPENAI_MODEL: 'gpt-paid-test',
    GEED_AI_ALLOW_PAID_PROVIDERS: 'true',
    GEED_AI_DOUBAO_API_KEY: 'doubao-private-test-key',
    GEED_AI_DOUBAO_MODEL: 'doubao-test-model',
    GEED_AI_DOUBAO_FREE_QUOTA_CONFIRMED: 'true',
    GEED_AI_DOUBAO_BILLING_DISABLED: 'true'
  }, async () => {
    globalThis.fetch = async url => {
      assert.equal(String(url), accountEnv.GEED_SUPABASE_URL + '/auth/v1/user');
      return response(200, { id: 'verified-user' });
    };
    const res = responseMock();
    await handler({ method: 'GET', headers: { authorization: 'Bearer verified-session' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.providers, [
      { id: 'openrouter', label: 'OpenRouter Free' },
      { id: 'cloudflare', label: 'Cloudflare Workers AI Free' },
      { id: 'doubao', label: 'Doubao Ark promotional free quota' }
    ]);
    assert.equal(res.body.provider_count, 3);
    assert.equal(res.body.free_only, true);
    assert.equal(res.body.agent_session.max_turns, 48);
    assert.equal(res.body.agent_session.expires_minutes, 60);
    assert.equal(res.body.agent_session.request_accounting, 'one request per bounded user prompt');
    assert.equal(JSON.stringify(res.body).includes('private-test-key'), false);
    assert.equal(JSON.stringify(res.body).includes('gpt-paid-test'), false);
    assert.equal(JSON.stringify(res.body).includes('server-only-test-secret'), false);
  });
});

test('Gemini free lane remains disabled until Free eligibility and billing-disabled flags are both confirmed', async () => {
  const common = {
    ...accountEnv,
    GEED_AI_PROVIDER_ORDER: 'gemini',
    GEED_AI_GEMINI_API_KEY: 'gemini-private-test-key',
    GEED_AI_GEMINI_MODEL: 'gemini-3.8-flash',
    GEED_AI_GEMINI_FREE_TIER_CONFIRMED: 'true'
  };
  await withEnv(common, async () => {
    globalThis.fetch = async () => response(200, { id: 'verified-user' });
    const res = responseMock();
    await handler({ method: 'GET', headers: { authorization: 'Bearer verified-session' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.providers, []);
  });
  await withEnv({ ...common, GEED_AI_GEMINI_BILLING_DISABLED: 'true' }, async () => {
    globalThis.fetch = async () => response(200, { id: 'verified-user' });
    const res = responseMock();
    await handler({ method: 'GET', headers: { authorization: 'Bearer verified-session' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.providers, [{ id: 'gemini', label: 'Gemini Developer API Free' }]);
  });
});

