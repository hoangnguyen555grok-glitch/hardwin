'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migration = fs.readFileSync(
  path.join(__dirname, '..', 'supabase/migrations/20261207090000_open_google_access_for_launch.sql'),
  'utf8'
);

test('new Google accounts receive active free access and AI entitlement by default', () => {
  assert.match(migration, /ai_access_enabled set default true/i);
  assert.match(migration, /monthly_ai_request_limit set default 2147483647/i);
  assert.match(migration, /monthly_ai_token_limit set default 2147483647/i);
  assert.match(migration, /insert into public\.entitlements\s*\([\s\S]*?values\s*\(\s*new\.id,\s*'free',\s*'active',\s*true,\s*2147483647,\s*2147483647/i);
});

test('existing accounts are included in the open-access launch policy', () => {
  assert.match(migration, /update public\.entitlements[\s\S]*?ai_access_enabled = true/i);
  assert.match(migration, /monthly_ai_request_limit = 2147483647/i);
  assert.match(migration, /monthly_ai_token_limit = 2147483647/i);
});
