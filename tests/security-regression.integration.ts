process.env.ENCRYPTION_KEY ||= 'aa'.repeat(32);
process.env.ENCRYPTION_KEY_ID ||= 'k1';
process.env.APP_URL ||= 'http://localhost:3000';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { pool, q } from '../lib/server/db';
import { sha256 } from '../lib/server/security';
import { seal, open, type CredentialContext } from '../lib/server/vault';
import { startAuthorization, consumeTransaction } from '../lib/server/oauth';
import { assertPublishingEnabled, publishingEnabled } from '../lib/server/env';
import { isAllowedOrigin, sessionUser } from '../lib/server/authz';

/**
 * Security regression suite (M06.05.1). Dedicated test file for the security
 * scenarios from the threat model and OAuth security assessment.
 * Pure tests run without a DB; session/OAuth tests need DATABASE_URL.
 */

const RUN = !!process.env.DATABASE_URL;
const WS = uuid(), USER = uuid(), SESSION_TOK = 'sec-test-session-' + uuid().replace(/-/g, '').slice(0, 32);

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
  // Set up a Meta authorization (facebook is AVAILABLE + configured via test env vars)
  process.env.META_CLIENT_ID ||= 'meta-test';
  process.env.META_CLIENT_SECRET ||= 'meta-sec';
  process.env.META_FACEBOOK_CONFIG_ID ||= 'cfg-fb-test';

  const r = await startAuthorization({ workspaceId: WS, userId: USER, sessionToken: SESSION_TOK + '-oauth', providerId: 'facebook' });
  assert.ok('url' in r, `startAuthorization failed: ${JSON.stringify(r)}`);
  const url = new URL((r as { url: string }).url);
  const state = url.searchParams.get('state')!;
  assert.ok(state, 'state must be present in authorization URL');

  // Create a fresh session for the OAuth test to avoid dependency on the revoked one
  const oauthSession = 'oauth-sess-' + uuid().replace(/-/g, '');
  await q(`INSERT INTO sessions(user_id,token_hash,expires_at,absolute_expires_at)
           VALUES($1,$2,now()+'7 days'::interval,now()+'30 days'::interval)`,
    [USER, sha256(oauthSession)]);

  // First consume — must succeed
  const tx1 = await consumeTransaction({ state, userId: USER, sessionToken: oauthSession });
  assert.ok(tx1, 'first consume must succeed');
  assert.equal(tx1!.provider, 'facebook');

  // Replay — must fail (pending→consumed; no pending row remains)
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
