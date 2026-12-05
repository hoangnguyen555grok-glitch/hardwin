'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { configuredProviders, providerOrder, routeChat } = require('../lib/ai-router');

test('Doubao Ark only joins the free pool after free-quota and no-billing confirmation', () => {
  const env = {
    GEED_AI_DOUBAO_API_KEY: 'owner-doubao-key',
    GEED_AI_DOUBAO_MODEL: 'doubao-endpoint-id',
    GEED_AI_PROVIDER_ORDER: 'cloudflare'
  };
  assert.deepEqual(configuredProviders(env), []);
  env.GEED_AI_DOUBAO_FREE_QUOTA_CONFIRMED = 'true';
  assert.deepEqual(configuredProviders(env), []);
  env.GEED_AI_DOUBAO_BILLING_DISABLED = 'true';
  assert.deepEqual(configuredProviders(env), ['doubao']);
  assert.deepEqual(providerOrder('general', env), ['doubao']);
});

test('Doubao route uses the official Ark-compatible endpoint and disables thinking for JSON agent output', async () => {
  const env = {
    GEED_AI_DOUBAO_API_KEY: 'owner-doubao-key',
    GEED_AI_DOUBAO_MODEL: 'doubao-endpoint-id',
    GEED_AI_DOUBAO_FREE_QUOTA_CONFIRMED: 'true',
    GEED_AI_DOUBAO_BILLING_DISABLED: 'true',
    GEED_AI_PROVIDER_ORDER: 'cloudflare'
  };
  let request;
  const result = await routeChat({
    env,
    jsonMode: true,
    messages: [{ role: 'user', content: 'Return a JSON object.' }],
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://ark.cn-beijing.volces.com/api/v3/chat/completions');
      assert.equal(options.headers.authorization, 'Bearer owner-doubao-key');
      request = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'doubao-endpoint-id',
          choices: [{ message: { content: '{"ok":true}' } }],
          usage: { prompt_tokens: 8, completion_tokens: 3 }
        })
      };
    }
  });
  assert.equal(result.provider, 'doubao');
  assert.deepEqual(request.thinking, { type: 'disabled' });
  assert.deepEqual(request.response_format, { type: 'json_object' });
});

test('Z.ai uses the OpenAI-compatible endpoint but remains disabled unless paid access is explicitly allowed', () => {
  const env = {
    GEED_AI_ZAI_API_KEY: 'owner-zai-key',
    GEED_AI_ZAI_MODEL: 'glm-model',
    GEED_AI_PROVIDER_ORDER: 'zai'
  };
  assert.deepEqual(configuredProviders(env), []);
  env.GEED_AI_ALLOW_PAID_PROVIDERS = 'true';
  assert.deepEqual(configuredProviders(env), ['zai']);
  assert.deepEqual(providerOrder('general', env), ['zai']);
});
