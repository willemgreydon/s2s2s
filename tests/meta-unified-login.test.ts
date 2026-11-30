process.env.ENCRYPTION_KEY ||= '00'.repeat(32);
process.env.META_CLIENT_ID = 'meta-app'; process.env.META_CLIENT_SECRET = 'meta-secret';
process.env.META_INSTAGRAM_CONFIG_ID = 'cfg-ig'; process.env.META_FACEBOOK_CONFIG_ID = 'cfg-fb';
process.env.META_GRAPH_VERSION = 'v27.0';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaExchanger, OAuthStageError, type ConsumedTx } from '../lib/server/oauth';

// Mocked token-exchange tests for the Instagram API with Unified Login (BISU/SUAT).
// No network, no DB: global.fetch is stubbed and every documented endpoint is asserted.
// Covers the M06.01 root cause — discovery must be PROVIDER-SCOPED and fault-isolated,
// and failures must surface a specific stage, never a generic "connection failed".

const igTx: ConsumedTx = {
  id: 'tx-ig', workspace_id: 'ws-1', user_id: 'u-1', provider: 'instagram', strategy: 'meta_unified_login',
  client_config_id: 'meta:meta-app:cfg-ig', redirect_uri: 'https://app/cb', scopes: ['instagram_basic', 'instagram_content_publish'],
  reconnect_account_id: null, post_auth_dest: '/app', verifier: null,
};
const fbTx: ConsumedTx = { ...igTx, id: 'tx-fb', provider: 'facebook', client_config_id: 'meta:meta-app:cfg-fb', scopes: ['pages_show_list', 'pages_manage_posts'] };

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const err = (status: number, message: string) => ({ ok: false, status, json: async () => ({ error: { message, code: status } }) });

function stubFetch(handler: (u: string) => unknown, calls: string[] = []) {
  const realFetch = global.fetch;
  global.fetch = (async (input: unknown) => { const u = String(input); calls.push(u); return handler(u); }) as typeof fetch;
  return () => { global.fetch = realFetch; };
}

test('Instagram exchange: BISU + IG discovery only, never the Pages edge or the legacy user-token path', async () => {
  const calls: string[] = [];
  const restore = stubFetch((u) => {
    if (u.includes('/oauth/access_token')) return ok({ access_token: 'BISU-TOKEN' });
    if (u.includes('/me/assigned_instagram_accounts')) return ok({ data: [{ id: '17841480340159924', username: 'mitterbergerlab' }] });
    if (u.endsWith('/me') || u.includes('/me?')) return ok({ id: 'sysuser-1' });
    throw new Error('unexpected fetch ' + u);
  }, calls);
  try {
    const r = await metaExchanger.exchange(igTx, 'AUTH_CODE');
    assert.equal(r.subject, 'sysuser-1');
    assert.equal(r.userToken, 'BISU-TOKEN');
    assert.equal(r.userTokenExpiry, null);
    assert.deepEqual(r.grantedScopes, []);
    assert.equal(r.discovered.length, 1);
    assert.equal(r.discovered[0].accountType, 'instagram_professional');
    assert.equal(r.discovered[0].externalId, '17841480340159924');
    assert.equal(r.discovered[0].token, 'BISU-TOKEN');
    // The IG flow must NOT touch the Pages edge or any legacy user-token path.
    assert.ok(!calls.some(c => c.includes('/me/assigned_pages')));
    assert.ok(!calls.some(c => c.includes('fb_exchange_token')));
    assert.ok(!calls.some(c => c.includes('grant_type')));
    assert.ok(!calls.some(c => c.includes('/me/accounts')));
    const exchange = calls.find(c => c.includes('/oauth/access_token'))!;
    assert.ok(exchange.includes('code=AUTH_CODE') && exchange.includes('client_id=meta-app') && exchange.includes('client_secret=meta-secret'));
  } finally { restore(); }
});

// THE ROOT CAUSE REGRESSION: a Facebook (Pages) BISU has no instagram_basic, so the
// Instagram edge errors. The old code made that call MANDATORY for every provider and
// collapsed the throw into a generic "connection failed", hiding a perfectly good Page.
test('Facebook exchange: discovers the Page via assigned_pages and NEVER calls the Instagram edge', async () => {
  const calls: string[] = [];
  const restore = stubFetch((u) => {
    if (u.includes('/oauth/access_token')) return ok({ access_token: 'BISU-FB' });
    if (u.includes('/me/assigned_instagram_accounts')) return err(100, 'instagram_basic permission required'); // would throw if called
    if (u.includes('/me/assigned_pages')) return ok({ data: [{ id: '903665856174574', name: 'Mitterberger:Lab' }] });
    if (u.endsWith('/me') || u.includes('/me?')) return ok({ id: 'sysuser-fb' });
    throw new Error('unexpected fetch ' + u);
  }, calls);
  try {
    const r = await metaExchanger.exchange(fbTx, 'AUTH_CODE');
    assert.equal(r.discovered.length, 1);
    assert.equal(r.discovered[0].accountType, 'facebook_page');
    assert.equal(r.discovered[0].externalId, '903665856174574');
    assert.ok(!calls.some(c => c.includes('/me/assigned_instagram_accounts')), 'Facebook flow must not call the Instagram edge');
  } finally { restore(); }
});

test('no_assets_shared: a successful but empty asset edge is a specific, non-generic stage', async () => {
  const restore = stubFetch((u) => {
    if (u.includes('/oauth/access_token')) return ok({ access_token: 'BISU' });
    if (u.includes('/me/assigned_instagram_accounts')) return ok({ data: [] }); // nothing shared during login
    if (u.endsWith('/me') || u.includes('/me?')) return ok({ id: 'su' });
    throw new Error('unexpected ' + u);
  });
  try {
    await assert.rejects(metaExchanger.exchange(igTx, 'c'), (e: unknown) => e instanceof OAuthStageError && e.stage === 'no_assets_shared');
  } finally { restore(); }
});

test('asset_discovery_failed: an errored asset edge is distinguished from an empty one', async () => {
  const restore = stubFetch((u) => {
    if (u.includes('/oauth/access_token')) return ok({ access_token: 'BISU' });
    if (u.includes('/me/assigned_instagram_accounts')) return err(200, 'requires App Review');
    if (u.endsWith('/me') || u.includes('/me?')) return ok({ id: 'su' });
    throw new Error('unexpected ' + u);
  });
  try {
    await assert.rejects(metaExchanger.exchange(igTx, 'c'), (e: unknown) => e instanceof OAuthStageError && e.stage === 'asset_discovery_failed');
  } finally { restore(); }
});

test('token_exchange_failed: a failed code exchange is a specific stage, and no secret leaks into the diagnostic', async () => {
  const restore = stubFetch((u) => {
    if (u.includes('/oauth/access_token')) return err(400, 'This authorization code has expired');
    throw new Error('unexpected ' + u);
  });
  try {
    await assert.rejects(metaExchanger.exchange(igTx, 'SENSITIVE_CODE'), (e: unknown) =>
      e instanceof OAuthStageError && e.stage === 'token_exchange_failed'
      && !String(e.safeDetail).includes('SENSITIVE_CODE') && !String(e.safeDetail).includes('meta-secret'));
  } finally { restore(); }
});
