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

test('dual LinkedIn apps resolve DISTINCT credentials — Personal and Community never cross', () => {
  const saved = { id: process.env.LINKEDIN_CLIENT_ID, s: process.env.LINKEDIN_CLIENT_SECRET,
                  cid: process.env.LINKEDIN_COMMUNITY_CLIENT_ID, cs: process.env.LINKEDIN_COMMUNITY_CLIENT_SECRET };
  process.env.LINKEDIN_CLIENT_ID = 'personal-id'; process.env.LINKEDIN_CLIENT_SECRET = 'personal-secret';
  process.env.LINKEDIN_COMMUNITY_CLIENT_ID = 'community-id'; process.env.LINKEDIN_COMMUNITY_CLIENT_SECRET = 'community-secret';

  const personal = providerConfig('linkedin')!;
  const community = providerConfig('linkedin_community')!;
  // Credentials are isolated per app — no bleed in either direction.
  assert.equal(personal.clientId, 'personal-id');
  assert.equal(personal.clientSecret, 'personal-secret');
  assert.equal(community.clientId, 'community-id');
  assert.equal(community.clientSecret, 'community-secret');
  // Client-config identity (the OAuth transaction binding key) is namespaced + distinct,
  // so a code issued for one app can never be exchanged with the other's secret.
  assert.equal(personal.clientConfigId, 'linkedin:personal-id');
  assert.equal(community.clientConfigId, 'linkedin_community:community-id');
  assert.notEqual(personal.clientConfigId, community.clientConfigId);
  // Community stays approval-gated even fully configured (the startAuthorization barrier).
  assert.equal(community.configured, true);
  assert.equal(community.runtimeState, 'ACCESS_REVIEW_REQUIRED');
  assert.notEqual(community.runtimeState, 'AVAILABLE');

  for (const [k, v] of Object.entries({ LINKEDIN_CLIENT_ID: saved.id, LINKEDIN_CLIENT_SECRET: saved.s,
      LINKEDIN_COMMUNITY_CLIENT_ID: saved.cid, LINKEDIN_COMMUNITY_CLIENT_SECRET: saved.cs }))
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
