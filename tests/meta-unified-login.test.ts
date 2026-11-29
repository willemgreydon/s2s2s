process.env.ENCRYPTION_KEY ||= '00'.repeat(32);
process.env.META_CLIENT_ID = 'meta-app'; process.env.META_CLIENT_SECRET = 'meta-secret';
process.env.META_INSTAGRAM_CONFIG_ID = 'cfg-ig'; process.env.META_FACEBOOK_CONFIG_ID = 'cfg-fb';
process.env.META_GRAPH_VERSION = 'v27.0';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaExchanger, type ConsumedTx } from '../lib/server/oauth';

// Mocked token-exchange test for the Instagram API with Unified Login (BISU/SUAT).
// No network, no DB: global.fetch is stubbed and every documented endpoint is asserted.
// Proves the legacy Facebook-Login path (fb_exchange_token + /me/accounts) is gone.

const tx: ConsumedTx = {
  id: 'tx-1', workspace_id: 'ws-1', user_id: 'u-1', provider: 'instagram', strategy: 'meta_unified_login',
  client_config_id: 'meta:meta-app:cfg-1', redirect_uri: 'https://app/cb', scopes: ['instagram_basic', 'instagram_content_publish'],
  reconnect_account_id: null, post_auth_dest: '/app', verifier: null,
};

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

test('Unified Login exchange yields a BISU, discovers IG + Page, and never calls the legacy user-token path', async () => {
  const calls: string[] = [];
  const realFetch = global.fetch;
  global.fetch = (async (input: unknown) => {
    const u = String(input);
    calls.push(u);
    if (u.includes('/oauth/access_token')) return ok({ access_token: 'BISU-TOKEN' });
    if (u.includes('/me/assigned_instagram_accounts')) return ok({ data: [{ id: '17841480340159924', username: 'mitterbergerlab' }] });
    if (u.includes('/me/assigned_pages')) return ok({ data: [{ id: '903665856174574', name: 'Mitterberger:Lab' }] });
    if (u.includes('/me')) return ok({ id: 'sysuser-1' });
    throw new Error('unexpected fetch ' + u);
  }) as typeof fetch;

  try {
    const r = await metaExchanger.exchange(tx, 'AUTH_CODE');

    // Subject is the business integration system user, not a Page/IG object.
    assert.equal(r.subject, 'sysuser-1');
    // One BISU covers every shared asset; it is each discovered account's token.
    assert.equal(r.userToken, 'BISU-TOKEN');
    assert.equal(r.userTokenExpiry, null);           // BISU lifetime is config-governed, not a user-token TTL
    assert.deepEqual(r.grantedScopes, []);           // requested ≠ granted; not verified here
    const ig = r.discovered.find(d => d.accountType === 'instagram_professional');
    const page = r.discovered.find(d => d.accountType === 'facebook_page');
    assert.equal(ig?.externalId, '17841480340159924');
    assert.equal(page?.externalId, '903665856174574');
    assert.equal(ig?.token, 'BISU-TOKEN');
    assert.equal(page?.token, 'BISU-TOKEN');

    // The code exchange carries client_id + client_secret + code, and NOT the
    // legacy user-token parameters.
    const exchange = calls.find(c => c.includes('/oauth/access_token'))!;
    assert.ok(exchange.includes('code=AUTH_CODE'));
    assert.ok(exchange.includes('client_id=meta-app') && exchange.includes('client_secret=meta-secret'));
    assert.ok(!calls.some(c => c.includes('fb_exchange_token')));  // no long-lived user-token exchange
    assert.ok(!calls.some(c => c.includes('grant_type')));          // no grant_type on the BISU exchange
    assert.ok(!calls.some(c => c.includes('/me/accounts')));        // no legacy Page discovery
  } finally {
    global.fetch = realFetch;
  }
});

test('an empty assigned_pages edge is tolerated (IG-only configuration)', async () => {
  const realFetch = global.fetch;
  global.fetch = (async (input: unknown) => {
    const u = String(input);
    if (u.includes('/oauth/access_token')) return ok({ access_token: 'BISU' });
    if (u.includes('/me/assigned_instagram_accounts')) return ok({ data: [{ id: 'ig-1', username: 'x' }] });
    if (u.includes('/me/assigned_pages')) return ok({});          // no Pages shared / edge absent
    if (u.includes('/me')) return ok({ id: 'su' });
    throw new Error('unexpected ' + u);
  }) as typeof fetch;
  try {
    const r = await metaExchanger.exchange(tx, 'c');
    assert.equal(r.discovered.length, 1);
    assert.equal(r.discovered[0].accountType, 'instagram_professional');
  } finally { global.fetch = realFetch; }
});
