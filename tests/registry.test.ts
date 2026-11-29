process.env.ENCRYPTION_KEY ||= '00'.repeat(32);
process.env.META_CLIENT_ID = 'meta-x'; process.env.META_CLIENT_SECRET = 'meta-s';
process.env.META_FACEBOOK_CONFIG_ID = 'cfg-fb'; process.env.META_INSTAGRAM_CONFIG_ID = 'cfg-ig';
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
  // Threads stays approval-gated regardless of config — represented but inert.
  assert.equal(providerConfig('threads')!.runtimeState, 'ACCESS_REVIEW_REQUIRED');
  assert.equal(providerConfig('threads')!.def.strategy, 'threads_oauth');
});

test('Unified Login auth URL carries each provider\'s OWN config_id and NEVER scope', () => {
  const ig = providerConfig('instagram')!;
  const fb = providerConfig('facebook')!;
  assert.equal(ig.def.strategy, 'meta_unified_login');
  // Separate configurations per use case — never crossed.
  assert.equal(ig.configId, 'cfg-ig');
  assert.equal(fb.configId, 'cfg-fb');
  const url = buildAuthUrl(ig, { state: 's', redirectUri: 'https://x/cb', scopes: ['instagram_basic'] });
  assert.equal(url.searchParams.get('config_id'), 'cfg-ig');
  assert.equal(url.searchParams.get('scope'), null);             // Meta: config_id replaces scope
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.ok(url.href.startsWith('https://www.facebook.com/'));
});

test('Meta provider is not "configured" without its config_id (config_id is required)', () => {
  const saved = process.env.META_FACEBOOK_CONFIG_ID;
  delete process.env.META_FACEBOOK_CONFIG_ID;
  const cfg = providerConfig('facebook')!;
  assert.equal(cfg.configured, false);
  assert.equal(cfg.runtimeState, 'CONFIGURATION_REQUIRED');
  assert.throws(() => buildAuthUrl(cfg, { state: 's', redirectUri: 'https://x/cb', scopes: [] }), /config_id/i);
  if (saved !== undefined) process.env.META_FACEBOOK_CONFIG_ID = saved;
});

test('Threads resolves its OWN credentials, never the Meta app credentials', () => {
  const saved = { id: process.env.THREADS_CLIENT_ID, s: process.env.THREADS_CLIENT_SECRET };
  process.env.THREADS_CLIENT_ID = 'threads-id'; process.env.THREADS_CLIENT_SECRET = 'threads-secret';
  const t = providerConfig('threads')!;
  assert.equal(t.clientId, 'threads-id');                        // not META_CLIENT_ID ('meta-x')
  assert.notEqual(t.clientId, process.env.META_CLIENT_ID);
  assert.equal(t.clientConfigId, 'threads:threads-id');
  assert.equal(t.configured, true);
  assert.equal(t.runtimeState, 'ACCESS_REVIEW_REQUIRED');        // gated even when configured
  for (const [k, v] of Object.entries({ THREADS_CLIENT_ID: saved.id, THREADS_CLIENT_SECRET: saved.s }))
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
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
