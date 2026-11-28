process.env.ENCRYPTION_KEY = 'aa'.repeat(32);
process.env.ENCRYPTION_KEY_ID = 'k1';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, open, openLegacyOrContext, envelopeKid, type CredentialContext } from '../lib/server/vault';
import { encrypt } from '../lib/server/security';

// Credential vault (Phase 05). Pure, no DB. Verifies authenticated encryption,
// context (AAD) binding that blocks cross-workspace/account substitution, key
// versioning + historical-key decryption (rotation), and legacy v1 compatibility.

const KEY_A = 'aa'.repeat(32), KEY_B = 'bb'.repeat(32);
const ctx = (over: Partial<CredentialContext> = {}): CredentialContext =>
  ({ workspaceId: 'ws-1', provider: 'facebook', category: 'account_token', credentialId: 'acc-1', accountId: 'acc-1', ...over });

function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  try { fn(); } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]!; } }
}

test('seal/open roundtrip under the active key', () => {
  withEnv({ ENCRYPTION_KEY: KEY_A, ENCRYPTION_KEY_ID: 'k1' }, () => {
    const env = seal('super-secret-token', ctx());
    assert.ok(env.startsWith('v2:k1:'));
    assert.equal(open(env, ctx()), 'super-secret-token');
    assert.equal(envelopeKid(env), 'k1');
    assert.ok(!env.includes('super-secret-token')); // no plaintext leakage into the envelope
  });
});

test('tampered ciphertext is rejected', () => {
  withEnv({ ENCRYPTION_KEY: KEY_A, ENCRYPTION_KEY_ID: 'k1' }, () => {
    const parts = seal('tok', ctx()).split(':');
    const last = parts[4];
    parts[4] = last.slice(0, -1) + (last.endsWith('0') ? '1' : '0'); // guaranteed-different mutation
    assert.throws(() => open(parts.join(':'), ctx()));
  });
});

test('tampered auth tag is rejected', () => {
  withEnv({ ENCRYPTION_KEY: KEY_A, ENCRYPTION_KEY_ID: 'k1' }, () => {
    const parts = seal('tok', ctx()).split(':');
    const tag = parts[3];
    parts[3] = tag.slice(0, -1) + (tag.endsWith('a') ? 'b' : 'a');
    assert.throws(() => open(parts.join(':'), ctx()));
  });
});

test('wrong key cannot open the envelope', () => {
  let env = '';
  withEnv({ ENCRYPTION_KEY: KEY_A, ENCRYPTION_KEY_ID: 'k1' }, () => { env = seal('tok', ctx()); });
  // Different active key, no historical key for k1 → cannot open.
  withEnv({ ENCRYPTION_KEY: KEY_B, ENCRYPTION_KEY_ID: 'k1', ENCRYPTION_KEYS_PREVIOUS: undefined }, () => {
    assert.throws(() => open(env, ctx()));
  });
});

test('wrong context (cross-workspace / cross-account) is rejected (AUTH-07)', () => {
  withEnv({ ENCRYPTION_KEY: KEY_A, ENCRYPTION_KEY_ID: 'k1' }, () => {
    const env = seal('tok', ctx());
    assert.throws(() => open(env, ctx({ workspaceId: 'ws-2' })), /auth|tag|decrypt|unable/i);
    assert.throws(() => open(env, ctx({ accountId: 'acc-2', credentialId: 'acc-2' })));
    assert.throws(() => open(env, ctx({ provider: 'linkedin' })));
  });
});

test('historical key decrypts after rotation; new seals use the new key', () => {
  let oldEnv = '';
  withEnv({ ENCRYPTION_KEY: KEY_A, ENCRYPTION_KEY_ID: 'k1' }, () => { oldEnv = seal('tok', ctx()); });
  withEnv({ ENCRYPTION_KEY: KEY_B, ENCRYPTION_KEY_ID: 'k2', ENCRYPTION_KEYS_PREVIOUS: JSON.stringify({ k1: KEY_A }) }, () => {
    assert.equal(open(oldEnv, ctx()), 'tok');              // old envelope still opens via historical key
    const reSealed = seal('tok', ctx());
    assert.equal(envelopeKid(reSealed), 'k2');             // re-encryption uses the active key
    assert.equal(open(reSealed, ctx()), 'tok');
  });
});

test('legacy v1 envelope opens and is flagged legacy', () => {
  withEnv({ ENCRYPTION_KEY: KEY_A, ENCRYPTION_KEY_ID: 'k1' }, () => {
    const v1 = encrypt('legacy-token');                    // pre-Phase-05 format, no AAD
    assert.ok(v1.startsWith('v1:'));
    const r = openLegacyOrContext(v1, ctx());
    assert.equal(r.value, 'legacy-token');
    assert.equal(r.legacy, true);
    // A v2 envelope goes through the context-checked path.
    const v2 = seal('new-token', ctx());
    assert.deepEqual(openLegacyOrContext(v2, ctx()), { value: 'new-token', legacy: false });
  });
});
