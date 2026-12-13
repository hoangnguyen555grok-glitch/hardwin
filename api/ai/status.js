'use strict';

const { configuredProviders, providerOrder, resolveMaxTokens } = require('../../lib/ai-router');
const { readConfig, getBearerToken, verifySupabaseUser } = require('../../lib/supabase-ai-gateway');
const { getOperatorUser } = require('../../lib/operator-access');

const COMMUNITY_PROVIDERS = Object.freeze({
  openrouter: 'OpenRouter Free',
  groq: 'Groq Free',
  cloudflare: 'Cloudflare Workers AI Free',
  gemini: 'Gemini Developer API Free',
  doubao: 'Doubao Ark promotional free quota'
});

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('vary', 'Authorization, Cookie');
  res.end(JSON.stringify(payload));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  const config = readConfig();
  if (!config) return send(res, 503, { error: 'AI account service is not configured.', code: 'AI_ACCOUNT_SERVICE_NOT_CONFIGURED' });

  let user = getOperatorUser(req);
  if (!user) {
    const token = getBearerToken(req);
    if (!token) return send(res, 401, { error: 'Sign in with Google or unlock the private operator session.', code: 'AUTH_REQUIRED' });
    try {
      user = await verifySupabaseUser({ token, config });
    } catch {
      return send(res, 503, { error: 'Account verification is temporarily unavailable.', code: 'AUTH_SERVICE_UNAVAILABLE' });
    }
    if (!user) return send(res, 401, { error: 'Your session is invalid or expired.', code: 'INVALID_SESSION' });
  }

  const allowed = new Set(configuredProviders().filter(name =>
    Object.hasOwn(COMMUNITY_PROVIDERS, name) &&
    (name !== 'doubao' || (process.env.GEED_AI_DOUBAO_FREE_QUOTA_CONFIRMED === 'true' &&
      process.env.GEED_AI_DOUBAO_BILLING_DISABLED === 'true'))));
  const active = [...new Set(['general', 'creative', 'reasoning', 'coding']
    .flatMap(task => providerOrder(task))
    .filter(name => allowed.has(name)))];

  return send(res, 200, {
    ok: true,
    providers: active.map(id => ({ id, label: COMMUNITY_PROVIDERS[id] })),
    provider_count: active.length,
    free_only: true,
    agent_session: {
      request_accounting: 'one request per bounded user prompt',
      token_accounting: 'all provider turns are counted',
      max_turns: 48,
      expires_minutes: 60
    },
    max_output_tokens: resolveMaxTokens(undefined)
  });
};
