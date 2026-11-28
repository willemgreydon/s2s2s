process.env.ENCRYPTION_KEY ||= '00'.repeat(32);
process.env.META_CLIENT_ID = 'meta-x'; process.env.META_CLIENT_SECRET = 'meta-s';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makePkce, buildAuthUrl, providerConfig, META_GRAPH_VERSION, LINKEDIN_VERSION } from '../lib/server/registry';

// Provider registry + PKCE unit tests (Phase 05). Pure.

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('PKCE generates a correct S256 challenge from its verifier', () => {
  const { verifier, challenge } = makePkce();
  assert.ok(verifier.length >= 43);                                   // RFC 7636 minimum entropy
  assert.equal(challenge, b64url(createHash('sha256').update(verifier).digest()));
  assert.notEqual(makePkce().verifier, makePkce().verifier);          // unique per transaction
});

test('a non-PKCE provider never emits code_challenge (no false PKCE claim)', () => {
  const cfg = providerConfig('facebook')!;
  assert.equal(cfg.def.pkce, false);
  const url = buildAuthUrl(cfg, { state: 's', redirectUri: 'https://x/cb', scopes: ['pages_show_list'], challenge: 'should-be-ignored' });
  assert.equal(url.searchParams.get('code_challenge'), null);
  assert.equal(url.searchParams.get('code_challenge_method'), null);
});

test('provider API versions are format-validated', () => {
  assert.match(META_GRAPH_VERSION(), /^v\d+\.\d+$/);
  assert.match(LINKEDIN_VERSION(), /^\d{6}$/);
  const saved = process.env.META_GRAPH_VERSION;
  process.env.META_GRAPH_VERSION = 'bogus';
  assert.throws(() => META_GRAPH_VERSION(), /v27\.0/);
  if (saved === undefined) delete process.env.META_GRAPH_VERSION; else process.env.META_GRAPH_VERSION = saved;
});

test('unconfigured provider reports CONFIGURATION_REQUIRED, not AVAILABLE', () => {
  const savedId = process.env.LINKEDIN_CLIENT_ID;
  delete process.env.LINKEDIN_CLIENT_ID;
  assert.equal(providerConfig('linkedin')!.runtimeState, 'CONFIGURATION_REQUIRED');
  if (savedId !== undefined) process.env.LINKEDIN_CLIENT_ID = savedId;
  // A not-implemented provider stays honest regardless of config.
  assert.equal(providerConfig('threads')!.runtimeState, 'NOT_IMPLEMENTED');
});
