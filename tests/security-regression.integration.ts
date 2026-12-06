process.env.ENCRYPTION_KEY ||= 'aa'.repeat(32);
process.env.ENCRYPTION_KEY_ID ||= 'k1';
process.env.APP_URL ||= 'http://localhost:3000';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { pool, q } from '../lib/server/db';
import { sha256 } from '../lib/server/security';
import { seal, open, validateVaultConfig, type CredentialContext } from '../lib/server/vault';
import { startAuthorization, consumeTransaction, checkRequiredScopes } from '../lib/server/oauth';
import { assertPublishingEnabled, publishingEnabled } from '../lib/server/env';
import { isAllowedOrigin, sessionUser } from '../lib/server/authz';

/**
 * Security regression suite (M06.05.1). Dedicated test file for the security
 * scenarios from the threat model and OAuth security assessment.
 * Pure tests run without a DB; session/OAuth tests need DATABASE_URL.
 */

const RUN = !!process.env.DATABASE_URL;
const WS = uuid(), USER = uuid();
// sessionUser() requires a 64-char hex token; two concatenated UUIDs (each 32 hex chars) is simplest.
const SESSION_TOK = uuid().replace(/-/g, '') + uuid().replace(/-/g, '');

before(async () => {
  if (!RUN) return;
  await q(`INSERT INTO workspaces(id,slug,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [WS, 'sec-' + WS.slice(0, 8), 'Security Test WS']);
  await q(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'x') ON CONFLICT DO NOTHING`, [USER, 'sec-' + USER + '@t.test']);
  await q(`INSERT INTO memberships(user_id,workspace_id,role,status) VALUES($1,$2,'OWNER','active') ON CONFLICT DO NOTHING`, [USER, WS]);
  // Create a session for session-revocation tests.
  const hash = sha256(SESSION_TOK);
  await q(`INSERT INTO sessions(user_id,token_hash,expires_at,absolute_expires_at)
           VALUES($1,$2,now()+'7 days'::interval,now()+'30 days'::interval) ON CONFLICT DO NOTHING`,
    [USER, hash]);
});

after(async () => { if (RUN) await pool.end(); });

// ── Pure tests (no DB) ───────────────────────────────────────────────────────

test('vault AUTH-07: cross-workspace envelope is rejected (pure, no DB)', () => {
  const ctx = (over: Partial<CredentialContext> = {}): CredentialContext => ({
    workspaceId: 'ws-a', provider: 'facebook', category: 'account_token',
    credentialId: 'acc-1', accountId: 'acc-1', ...over,
  });
  const env = seal('token-value', ctx());
  // Same workspace, same everything → succeeds
  assert.equal(open(env, ctx()), 'token-value');
  // Different workspace → GCM auth failure
  assert.throws(() => open(env, ctx({ workspaceId: 'ws-b' })));
  // Different provider → GCM auth failure
  assert.throws(() => open(env, ctx({ provider: 'linkedin' })));
  // Different account → GCM auth failure
  assert.throws(() => open(env, ctx({ accountId: 'acc-2', credentialId: 'acc-2' })));
});

test('publishing fail-closed: assertPublishingEnabled throws when env not set (pure)', () => {
  const saved = process.env.PUBLISHING_ENABLED;
  try {
    delete process.env.PUBLISHING_ENABLED;
    assert.equal(publishingEnabled(), false);
    assert.throws(() => assertPublishingEnabled(), /PUBLISHING_DISABLED/);
    process.env.PUBLISHING_ENABLED = 'false';
    assert.throws(() => assertPublishingEnabled(), /PUBLISHING_DISABLED/);
    process.env.PUBLISHING_ENABLED = 'true';
    assert.doesNotThrow(() => assertPublishingEnabled());
  } finally {
    if (saved === undefined) delete process.env.PUBLISHING_ENABLED;
    else process.env.PUBLISHING_ENABLED = saved;
  }
});

test('CSRF same-origin: missing/wrong Origin rejected (pure)', () => {
  // isAllowedOrigin is the testable primitive backing assertSameOrigin.
  const APP = 'http://localhost:3000';
  assert.equal(isAllowedOrigin(null, APP), false, 'missing Origin must be rejected');
  assert.equal(isAllowedOrigin('', APP), false, 'empty Origin must be rejected');
  assert.equal(isAllowedOrigin('http://localhost:3000', APP), true, 'exact match must pass');
  assert.equal(isAllowedOrigin('http://evil.com', APP), false, 'wrong origin must be rejected');
  assert.equal(isAllowedOrigin('http://localhost:3001', APP), false, 'wrong port must be rejected');
});

// ── CV-03: validateVaultConfig startup validation ──────────────────────────────

test('CV-03: absent ENCRYPTION_KEYS_PREVIOUS is valid (pure)', () => {
  const saved = process.env.ENCRYPTION_KEYS_PREVIOUS;
  try {
    delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    assert.doesNotThrow(() => validateVaultConfig());
  } finally {
    if (saved === undefined) delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    else process.env.ENCRYPTION_KEYS_PREVIOUS = saved;
  }
});

test('CV-03: valid previous keys accepted (pure)', () => {
  const saved = process.env.ENCRYPTION_KEYS_PREVIOUS;
  try {
    process.env.ENCRYPTION_KEYS_PREVIOUS = JSON.stringify({ k0: 'bb'.repeat(32) });
    assert.doesNotThrow(() => validateVaultConfig());
  } finally {
    if (saved === undefined) delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    else process.env.ENCRYPTION_KEYS_PREVIOUS = saved;
  }
});

test('CV-03: malformed JSON rejects at startup (pure)', () => {
  const saved = process.env.ENCRYPTION_KEYS_PREVIOUS;
  try {
    process.env.ENCRYPTION_KEYS_PREVIOUS = 'not-json{';
    assert.throws(() => validateVaultConfig(), /must be valid JSON/);
  } finally {
    if (saved === undefined) delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    else process.env.ENCRYPTION_KEYS_PREVIOUS = saved;
  }
});

test('CV-03: array JSON rejects (pure)', () => {
  const saved = process.env.ENCRYPTION_KEYS_PREVIOUS;
  try {
    process.env.ENCRYPTION_KEYS_PREVIOUS = JSON.stringify(['notanobject']); // valid JSON but an array
    assert.throws(() => validateVaultConfig(), /must be a JSON object/);
  } finally {
    if (saved === undefined) delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    else process.env.ENCRYPTION_KEYS_PREVIOUS = saved;
  }
});

test('CV-03: bad hex key (too short) rejects (pure)', () => {
  const saved = process.env.ENCRYPTION_KEYS_PREVIOUS;
  try {
    process.env.ENCRYPTION_KEYS_PREVIOUS = JSON.stringify({ k0: 'deadbeef' }); // only 4 bytes
    assert.throws(() => validateVaultConfig(), /must be 32 bytes/);
  } finally {
    if (saved === undefined) delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    else process.env.ENCRYPTION_KEYS_PREVIOUS = saved;
  }
});

test('CV-03: active kid collision rejects (pure)', () => {
  const saved = process.env.ENCRYPTION_KEYS_PREVIOUS;
  const activeKid = process.env.ENCRYPTION_KEY_ID || 'k1';
  try {
    process.env.ENCRYPTION_KEYS_PREVIOUS = JSON.stringify({ [activeKid]: 'cc'.repeat(32) });
    assert.throws(() => validateVaultConfig(), /conflicts with the active/);
  } finally {
    if (saved === undefined) delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    else process.env.ENCRYPTION_KEYS_PREVIOUS = saved;
  }
});

// ── Provider scope verification ────────────────────────────────────────────────

test('scope check: full required set present returns no missing (pure)', () => {
  const missing = checkRequiredScopes(['openid', 'profile', 'w_member_social'], ['openid', 'profile', 'w_member_social', 'email']);
  assert.equal(missing.length, 0);
});

test('scope check: missing required scope is detected (pure)', () => {
  const missing = checkRequiredScopes(['openid', 'profile', 'w_member_social'], ['openid', 'profile']);
  assert.deepEqual(missing, ['w_member_social']);
});

test('scope check: empty granted set returns all required as missing (pure)', () => {
  const missing = checkRequiredScopes(['openid', 'profile'], []);
  assert.deepEqual(missing, ['openid', 'profile']);
});

// ── Vault envelope integrity ────────────────────────────────────────────────────

test('vault: malformed envelope format is rejected (pure)', () => {
  const ctx: CredentialContext = { workspaceId: 'ws', provider: 'facebook', category: 'account_token', credentialId: 'c1' };
  assert.throws(() => open('v2:only-two-parts', ctx), /Not a v2 credential envelope/);
  assert.throws(() => open('v3:kid:iv:tag:ct', ctx), /Not a v2 credential envelope/);
  assert.throws(() => open('', ctx));
});

// ── Integration tests (require DATABASE_URL) ─────────────────────────────────

test('revoked session is rejected after logout', { skip: !RUN }, async () => {
  // Verify the session exists first
  const before_user = await sessionUser(SESSION_TOK);
  assert.ok(before_user, 'session should be valid before revocation');
  assert.equal(before_user.id, USER);

  // Revoke the session directly (simulating logout)
  await q(`DELETE FROM sessions WHERE token_hash=$1`, [sha256(SESSION_TOK)]);

  // Session must now be rejected
  const after_user = await sessionUser(SESSION_TOK);
  assert.equal(after_user, null, 'revoked session must return null');
});

test('OAuth replay: consumed transaction cannot be reused', { skip: !RUN }, async () => {
  process.env.META_CLIENT_ID ||= 'meta-test';
  process.env.META_CLIENT_SECRET ||= 'meta-sec';
  process.env.META_FACEBOOK_CONFIG_ID ||= 'cfg-fb-test';

  // Session must exist in DB first — consumeTransaction enforces session_hash binding.
  const oauthSession = uuid().replace(/-/g, '') + uuid().replace(/-/g, '');
  await q(`INSERT INTO sessions(user_id,token_hash,expires_at,absolute_expires_at)
           VALUES($1,$2,now()+'7 days'::interval,now()+'30 days'::interval)`,
    [USER, sha256(oauthSession)]);

  // Start authorization with the registered session so the transaction's session_hash matches.
  const r = await startAuthorization({ workspaceId: WS, userId: USER, sessionToken: oauthSession, providerId: 'facebook' });
  assert.ok('url' in r, `startAuthorization failed: ${JSON.stringify(r)}`);
  const state = new URL((r as { url: string }).url).searchParams.get('state')!;
  assert.ok(state, 'state must be present in authorization URL');

  // First consume — must succeed (pending → consumed).
  const tx1 = await consumeTransaction({ state, userId: USER, sessionToken: oauthSession });
  assert.ok(tx1, 'first consume must succeed');
  assert.equal(tx1!.provider, 'facebook');

  // Replay — must fail (no pending row remains).
  const tx2 = await consumeTransaction({ state, userId: USER, sessionToken: oauthSession });
  assert.equal(tx2, null, 'replay of consumed state must return null');
});

test('OAuth expired transaction rejected', { skip: !RUN }, async () => {
  process.env.META_CLIENT_ID ||= 'meta-test';
  process.env.META_CLIENT_SECRET ||= 'meta-sec';
  process.env.META_FACEBOOK_CONFIG_ID ||= 'cfg-fb-test';

  // Start a transaction and immediately expire it in the DB
  const sess2 = 'expire-sess-' + uuid().replace(/-/g, '');
  await q(`INSERT INTO sessions(user_id,token_hash,expires_at,absolute_expires_at)
           VALUES($1,$2,now()+'7 days'::interval,now()+'30 days'::interval)`,
    [USER, sha256(sess2)]);
  const r = await startAuthorization({ workspaceId: WS, userId: USER, sessionToken: sess2, providerId: 'facebook' });
  assert.ok('url' in r);
  const state = new URL((r as { url: string }).url).searchParams.get('state')!;

  // Force-expire by moving expires_at to the past
  await q(`UPDATE provider_authorization_transactions SET expires_at=now()-'1 second'::interval WHERE state_hash=$1`, [sha256(state)]);

  const tx = await consumeTransaction({ state, userId: USER, sessionToken: sess2 });
  assert.equal(tx, null, 'expired transaction must be rejected');
});
