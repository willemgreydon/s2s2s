process.env.ENCRYPTION_KEY ||= '00'.repeat(32);
process.env.ENCRYPTION_KEY_ID ||= 'k1';
process.env.APP_URL ||= 'http://localhost:3000';
process.env.META_CLIENT_ID ||= 'meta-app-123';
process.env.META_CLIENT_SECRET ||= 'meta-secret';
process.env.META_FACEBOOK_CONFIG_ID ||= 'cfg-123';   // Unified Login config_id (FB) — required for a configured Meta provider
process.env.META_INSTAGRAM_CONFIG_ID ||= 'cfg-ig';
process.env.LINKEDIN_CLIENT_ID ||= 'li-app-123';
process.env.LINKEDIN_CLIENT_SECRET ||= 'li-secret';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { pool, q } from '../lib/server/db';
import { sha256 } from '../lib/server/security';
import { seal, open } from '../lib/server/vault';
import {
  startAuthorization, consumeTransaction, recordExchange, type ConsumedTx, type ExchangeResult,
} from '../lib/server/oauth';
import { connectSelected, listDiscovered, ConnectionError } from '../lib/server/connections';
import { capabilityGate, refreshCredential, openAccountToken, packToken, type CredentialRefresher, type RefreshOutcome } from '../lib/server/credentials';
import { recordIntent, markInProgress, setExternalRef, completeOperation, getOperation, type OpOwner } from '../lib/server/operations';

// Phase 05 security + lifecycle suite. Real disposable Postgres (DATABASE_URL),
// migrations applied; all provider I/O is a deterministic fake (no network, no
// real credentials). Proves the invariants the phase must not ship without.
const RUN = !!process.env.DATABASE_URL;

const WS = uuid(), USER = uuid(), SESSION = 'session-token-' + uuid();
const mkState = () => (uuid() + uuid()).replace(/-/g, ''); // 64 hex chars, unique per run (no state_hash collision across reruns)

before(async () => {
  if (!RUN) return;
  await q(`INSERT INTO workspaces(id,slug,name) VALUES($1,$2,$3)`, [WS, 'ws-' + WS.slice(0, 8), 'Test WS']);
  await q(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'x')`, [USER, USER + '@t.test']);
  await q(`INSERT INTO memberships(user_id,workspace_id,role,status) VALUES($1,$2,'OWNER','active')`, [USER, WS]);
});
after(async () => { if (RUN) await pool.end(); });

const fbExchange = (over: Partial<ExchangeResult> = {}): ExchangeResult => ({
  subject: 'fb-user-1', grantedScopes: [], userToken: 'USER-TOKEN',
  discovered: [
    { externalId: 'PAGE_A', accountType: 'facebook_page', displayName: 'Page A', token: 'PAGE_A_TOKEN' },
    { externalId: 'IG_A', accountType: 'instagram_professional', displayName: 'ig_a', username: 'ig_a', token: 'PAGE_A_TOKEN' },
  ], ...over,
});

// ── OAuth transaction lifecycle ─────────────────────────────────────────────────
test('authorized start creates a pending transaction; unconfigured provider errors', { skip: !RUN }, async () => {
  const r = await startAuthorization({ workspaceId: WS, userId: USER, sessionToken: SESSION, providerId: 'facebook' });
  assert.ok('url' in r && r.url.includes('facebook.com'));
  const started = new URL((r as { url: string }).url);
  assert.equal(started.searchParams.get('config_id'), process.env.META_FACEBOOK_CONFIG_ID ?? null); // Unified Login carries config_id…
  assert.equal(started.searchParams.get('scope'), null);          // …and NEVER scope (Meta: scope must not be used)
  assert.equal(started.searchParams.get('response_type'), 'code');
  assert.ok(!r.url.includes('code_challenge')); // meta strategy declares no PKCE — never falsely claimed
  // Threads is an independent OAuth strategy but gated ACCESS_REVIEW_REQUIRED (no accounts
  // yet, review pending) — the implState barrier refuses it even if its creds were set.
  const gated = await startAuthorization({ workspaceId: WS, userId: USER, sessionToken: SESSION, providerId: 'threads' });
  assert.deepEqual(gated, { error: 'provider_access_review_required' });
});

test('a transaction is single-use; replay, expiry, wrong user/session/provider are rejected', { skip: !RUN }, async () => {
  const state = mkState();
  const txId = uuid();
  await q(`INSERT INTO provider_authorization_transactions(id,workspace_id,user_id,session_hash,provider,strategy,client_config_id,redirect_uri,scopes,state_hash,post_auth_dest,expires_at)
    VALUES($1,$2,$3,$4,'facebook','meta_unified_login','meta:x','${process.env.APP_URL}/api/oauth/callback','{}',$5,'/app?view=channels',now()+interval '10 min')`,
    [txId, WS, USER, sha256(SESSION), sha256(state)]);
  // wrong session / wrong user → null (these do NOT consume the row)
  assert.equal(await consumeTransaction({ state, userId: USER, sessionToken: 'other' }), null);
  assert.equal(await consumeTransaction({ state, userId: uuid(), sessionToken: SESSION }), null);
  // correct → consumed once
  const ok = await consumeTransaction({ state, userId: USER, sessionToken: SESSION });
  assert.ok(ok && ok.provider === 'facebook');
  // replay of the now-consumed state → null
  assert.equal(await consumeTransaction({ state, userId: USER, sessionToken: SESSION }), null);

  // wrong provider binding → null (on its own row: a mismatched callback burns the single-use tx)
  const stP = mkState();
  await q(`INSERT INTO provider_authorization_transactions(id,workspace_id,user_id,session_hash,provider,strategy,client_config_id,redirect_uri,scopes,state_hash,post_auth_dest,expires_at)
    VALUES($1,$2,$3,$4,'facebook','meta_unified_login','meta:x','x','{}',$5,'/app?view=channels',now()+interval '10 min')`,
    [uuid(), WS, USER, sha256(SESSION), sha256(stP)]);
  assert.equal(await consumeTransaction({ state: stP, userId: USER, sessionToken: SESSION, providerFromCallback: 'linkedin' }), null);

  // expired transaction → null
  const st2 = mkState();
  await q(`INSERT INTO provider_authorization_transactions(id,workspace_id,user_id,session_hash,provider,strategy,client_config_id,redirect_uri,scopes,state_hash,post_auth_dest,expires_at)
    VALUES($1,$2,$3,$4,'facebook','meta_unified_login','meta:x','x','{}',$5,'/app?view=channels',now()-interval '1 min')`,
    [uuid(), WS, USER, sha256(SESSION), sha256(st2)]);
  assert.equal(await consumeTransaction({ state: st2, userId: USER, sessionToken: SESSION }), null);
});

// ── Concurrent callback consumption: only one wins ──────────────────────────────
test('two concurrent callbacks for one transaction — exactly one consumes it', { skip: !RUN }, async () => {
  const state = mkState();
  await q(`INSERT INTO provider_authorization_transactions(id,workspace_id,user_id,session_hash,provider,strategy,client_config_id,redirect_uri,scopes,state_hash,post_auth_dest,expires_at)
    VALUES($1,$2,$3,$4,'facebook','meta_unified_login','meta:x','x','{}',$5,'/app?view=channels',now()+interval '10 min')`,
    [uuid(), WS, USER, sha256(SESSION), sha256(state)]);
  const [a, b] = await Promise.all([
    consumeTransaction({ state, userId: USER, sessionToken: SESSION }),
    consumeTransaction({ state, userId: USER, sessionToken: SESSION }),
  ]);
  assert.equal([a, b].filter(Boolean).length, 1); // atomic single-use under concurrency
});

// ── Discovery → explicit selection → capability unknown-by-default ──────────────
async function freshExchangedTx(over: Partial<ExchangeResult> = {}, reconnectAccountId?: string): Promise<ConsumedTx> {
  const state = uuid().replace(/-/g, '') + uuid().replace(/-/g, '');
  const txId = uuid();
  await q(`INSERT INTO provider_authorization_transactions(id,workspace_id,user_id,session_hash,provider,strategy,client_config_id,redirect_uri,scopes,state_hash,post_auth_dest,reconnect_account_id,expires_at)
    VALUES($1,$2,$3,$4,'facebook','meta_unified_login','meta:x','x','{}',$5,'/app?view=channels',$6,now()+interval '10 min')`,
    [txId, WS, USER, sha256(SESSION), sha256(state), reconnectAccountId ?? null]);
  const tx = (await consumeTransaction({ state, userId: USER, sessionToken: SESSION }))!;
  await recordExchange(tx, fbExchange(over));
  return tx;
}

test('discovery persists accounts without connecting; explicit selection connects one; capability is unknown by default', { skip: !RUN }, async () => {
  const tx = await freshExchangedTx();
  const discovered = await listDiscovered(WS, tx.id);
  assert.equal(discovered.length, 2);                 // page + ig discovered, none auto-connected
  assert.equal((await q(`SELECT count(*)::int n FROM accounts WHERE workspace_id=$1`, [WS])).rows[0].n, 0);

  const { connected } = await connectSelected({ workspaceId: WS, userId: USER, transactionId: tx.id, selections: ['PAGE_A'] });
  assert.equal(connected.length, 1);
  const acc = connected[0].accountId;
  // Unknown-by-default: single_image capability is NOT supported without verified scope → worker is blocked.
  const gate = await capabilityGate(acc, 'single_image');
  assert.ok(gate?.block, 'capability must block until verified');
  // Selecting an account that was never discovered is impossible (not in the set).
  await assert.rejects(connectSelected({ workspaceId: WS, userId: USER, transactionId: tx.id, selections: ['PAGE_NEVER'] }), /NOTHING_SELECTED/);
});

test('reauthorizing a DIFFERENT external account is rejected (AUTH-09 substitution)', { skip: !RUN }, async () => {
  const tx1 = await freshExchangedTx();
  const { connected } = await connectSelected({ workspaceId: WS, userId: USER, transactionId: tx1.id, selections: ['PAGE_A'] });
  const accA = connected[0].accountId;
  // Reconnect bound to account A, but the user authorizes PAGE_B → must be refused.
  const tx2 = await freshExchangedTx({ discovered: [{ externalId: 'PAGE_B', accountType: 'facebook_page', displayName: 'Page B', token: 'B_TOK' }] }, accA);
  await assert.rejects(connectSelected({ workspaceId: WS, userId: USER, transactionId: tx2.id, selections: ['PAGE_B'] }),
    (e: unknown) => e instanceof ConnectionError && e.message === 'ACCOUNT_SUBSTITUTION');
  // Account A identity preserved.
  const still = (await q(`SELECT provider_account_id FROM accounts WHERE id=$1`, [accA])).rows[0];
  assert.equal(still.provider_account_id, 'PAGE_A');
});

test('the vault-sealed account token opens through the narrow resolver', { skip: !RUN }, async () => {
  const tx = await freshExchangedTx();
  const { connected } = await connectSelected({ workspaceId: WS, userId: USER, transactionId: tx.id, selections: ['PAGE_A'] });
  const row = (await q<{ provider: string; account_id: string; workspace_id: string; encrypted_token: string }>(
    `SELECT provider, id AS account_id, workspace_id, encrypted_token FROM accounts WHERE id=$1`, [connected[0].accountId])).rows[0];
  assert.equal(openAccountToken(row).token, 'PAGE_A_TOKEN');
});

test('a grant credential created by the exchange flow seals/opens with the credential ROW id (AAD context consistency)', { skip: !RUN }, async () => {
  await freshExchangedTx();
  // Scope to THIS run's workspace + the exchange flow's grant subject — never "the latest",
  // which on a non-reset DB can grab a credential another test/run left mid-refresh.
  const c = (await q<{ id: string; grant_id: string; token_envelope: string }>(
    `SELECT c.id, c.grant_id, c.token_envelope FROM provider_credentials c JOIN provider_grants g ON g.id=c.grant_id
      WHERE c.workspace_id=$1 AND g.subject='fb-user-1' AND c.category='user_grant'`, [WS])).rows[0];
  // Regression (obs 14252): recordExchange must seal with the credential ROW id, not the
  // grant id — otherwise reopening with the row-id context throws. The BISU is not
  // programmatically refreshable (reauth), so the regression is proven by opening it.
  const token = open(c.token_envelope, { workspaceId: WS, provider: 'facebook', category: 'user_grant', credentialId: c.id, grantId: c.grant_id });
  assert.equal(token, 'USER-TOKEN');
});

// ── Refresh engine (fenced, provider-aware) ─────────────────────────────────────
// 'test_refresh' is a SYNTHETIC provider (absent from PROVIDERS, so its refresh
// strategy is undefined and the reauth short-circuit does not apply) used purely to
// exercise the engine's rotate/CAS/lease mechanics. No shipping provider refreshes
// programmatically today: Meta uses a BISU (reauth), LinkedIn is reauth by policy.
async function seedGrantCredential(provider = 'test_refresh'): Promise<string> {
  const gid = uuid(), cid = uuid();
  await q(`INSERT INTO provider_grants(id,workspace_id,provider,strategy,client_config_id,subject) VALUES($1,$2,$3,'s','c',$4)`, [gid, WS, provider, 'subj-' + cid]);
  const env = seal(packToken({ access: 'OLD-ACCESS', refresh: 'OLD-REFRESH' }), { workspaceId: WS, provider, category: 'user_grant', credentialId: cid, grantId: gid });
  await q(`INSERT INTO provider_credentials(id,workspace_id,provider,category,grant_id,token_envelope,state) VALUES($1,$2,$3,'user_grant',$4,$5,'valid')`, [cid, WS, provider, gid, env]);
  return cid;
}
const rotating = (o: Partial<Extract<RefreshOutcome, { kind: 'rotated' }>> = {}): CredentialRefresher =>
  ({ async refresh() { return { kind: 'rotated', accessToken: 'NEW-ACCESS', refreshToken: 'NEW-REFRESH', ...o }; } });

test('valid refresh rotates the token and bumps the version', { skip: !RUN }, async () => {
  const cid = await seedGrantCredential();
  const r = await refreshCredential(cid, { refresher: rotating(), leaseOwner: 'w1' });
  assert.equal(r, 'REFRESHED');
  const row = (await q<{ cred_version: number; state: string }>(`SELECT cred_version,state FROM provider_credentials WHERE id=$1`, [cid])).rows[0];
  assert.equal(row.cred_version, 2);
  assert.equal(row.state, 'valid');
});

test('reauth-only providers (meta BISU, linkedin) never fake a refresh', { skip: !RUN }, async () => {
  // Meta Unified Login issues a BISU/SUAT refreshed only via the BISU Management API
  // (not implemented) — so facebook/instagram are reauth, exactly like LinkedIn. The
  // engine must refuse to fabricate a rotation for any of them, leaving state intact.
  for (const provider of ['facebook', 'instagram', 'linkedin']) {
    const cid = await seedGrantCredential(provider);
    assert.equal(await refreshCredential(cid, { refresher: rotating(), leaseOwner: 'w1' }), 'UNSUPPORTED');
    assert.equal((await q(`SELECT state FROM provider_credentials WHERE id=$1`, [cid])).rows[0].state, 'valid'); // untouched, not forced
  }
});

test('a concurrently-leased credential returns LOCKED (no double refresh)', { skip: !RUN }, async () => {
  const cid = await seedGrantCredential();
  await q(`UPDATE provider_credentials SET refresh_lease_owner='other',refresh_lease_token=gen_random_uuid(),refresh_lease_expires_at=now()+interval '1 min',state='refreshing' WHERE id=$1`, [cid]);
  assert.equal(await refreshCredential(cid, { refresher: rotating(), leaseOwner: 'w1' }), 'LOCKED');
});

test('a stale rotation loses the CAS race and is discarded, not forced (AUTH-11)', { skip: !RUN }, async () => {
  const cid = await seedGrantCredential();
  // The refresher simulates a competing writer that bumps cred_version mid-flight.
  const competing: CredentialRefresher = { async refresh() {
    await q(`UPDATE provider_credentials SET cred_version=cred_version+1 WHERE id=$1`, [cid]);
    return { kind: 'rotated', accessToken: 'LATE-ACCESS' };
  } };
  assert.equal(await refreshCredential(cid, { refresher: competing, leaseOwner: 'w1' }), 'STALE');
  // Our late token was never forced in; the winner's version stands and the lease is released.
  const row = (await q<{ cred_version: number; refresh_lease_owner: string | null; state: string }>(
    `SELECT cred_version, refresh_lease_owner, state FROM provider_credentials WHERE id=$1`, [cid])).rows[0];
  assert.equal(row.cred_version, 2);            // the competing bump, not our +1
  assert.equal(row.refresh_lease_owner, null);  // lease released on STALE
  assert.notEqual(row.state, 'refreshing');
});

test('ambiguous and invalid-grant refreshes transition to needs_reauth', { skip: !RUN }, async () => {
  const amb = await seedGrantCredential();
  assert.equal(await refreshCredential(amb, { refresher: { async refresh() { return { kind: 'ambiguous' }; } }, leaseOwner: 'w1' }), 'AMBIGUOUS');
  assert.equal((await q(`SELECT state FROM provider_credentials WHERE id=$1`, [amb])).rows[0].state, 'needs_reauth');
  const inv = await seedGrantCredential();
  assert.equal(await refreshCredential(inv, { refresher: { async refresh() { return { kind: 'invalid_grant' }; } }, leaseOwner: 'w1' }), 'NEEDS_REAUTH');
  assert.equal((await q(`SELECT state FROM provider_credentials WHERE id=$1`, [inv])).rows[0].state, 'needs_reauth');
});

// ── Operation journal (durable intent, resume, fencing, ambiguity) ──────────────
async function seedPublishingTarget(): Promise<{ targetId: string; accountId: string; owner: OpOwner }> {
  const cid = uuid(), accId = uuid(), tid = uuid(), token = uuid();
  await q(`INSERT INTO content(id,workspace_id,title,caption,status) VALUES($1,$2,'t','c','scheduled')`, [cid, WS]);
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,status) VALUES($1,$2,'facebook',$3,'P',$4,'connected')`,
    [accId, WS, 'EXT-' + accId, seal('tok', { workspaceId: WS, provider: 'facebook', category: 'account_token', credentialId: accId, accountId: accId })]);
  await q(`INSERT INTO publication_targets(id,workspace_id,content_id,account_id,status,scheduled_at,idempotency_key,lease_owner,lease_token,attempt_count)
    VALUES($1,$2,$3,$4,'publishing',now(),$5,'worker-1',$6,1)`, [tid, WS, cid, accId, 'idem-' + tid, token]);
  return { targetId: tid, accountId: accId, owner: { workerId: 'worker-1', leaseToken: token } };
}

test('durable intent is recorded before the external call and resumes idempotently', { skip: !RUN }, async () => {
  const { targetId, accountId, owner } = await seedPublishingTarget();
  const first = await recordIntent({ workspaceId: WS, publicationId: targetId, provider: 'facebook', accountId, opKey: 'ig:container', opType: 'upload_init', seq: 1, owner });
  assert.ok(first?.created);
  // Persist the provider-returned container id as soon as it is known.
  assert.ok(await setExternalRef(targetId, first!.op.id, 'CONTAINER_123', owner));
  // A NEW attempt (same op_key) resumes: same row, same external evidence, never repeated.
  const resumed = await recordIntent({ workspaceId: WS, publicationId: targetId, provider: 'facebook', accountId, opKey: 'ig:container', opType: 'upload_init', seq: 1, owner });
  assert.equal(resumed?.created, false);
  assert.equal(resumed?.op.id, first?.op.id);
  assert.equal((await getOperation(targetId, 'ig:container'))?.external_ref, 'CONTAINER_123');
});

test('a stale worker cannot mutate the operation journal (lease fencing)', { skip: !RUN }, async () => {
  const { targetId, accountId, owner } = await seedPublishingTarget();
  const op = await recordIntent({ workspaceId: WS, publicationId: targetId, provider: 'facebook', accountId, opKey: 'publish', opType: 'publish', seq: 2, owner });
  const stale: OpOwner = { workerId: 'worker-1', leaseToken: uuid() }; // superseded token
  assert.equal(await markInProgress(targetId, op!.op.id, stale), false);
  assert.equal(await completeOperation(targetId, op!.op.id, { state: 'succeeded', certainty: 'executed' }, stale), false);
  // The real owner still can.
  assert.equal(await markInProgress(targetId, op!.op.id, owner), true);
});

test('an ambiguous operation is recorded as ambiguous/unknown, never silently safe', { skip: !RUN }, async () => {
  const { targetId, accountId, owner } = await seedPublishingTarget();
  const op = await recordIntent({ workspaceId: WS, publicationId: targetId, provider: 'facebook', accountId, opKey: 'publish', opType: 'publish', seq: 2, owner });
  await completeOperation(targetId, op!.op.id, { state: 'ambiguous', certainty: 'unknown' }, owner);
  const after = await getOperation(targetId, 'publish');
  assert.equal(after?.state, 'ambiguous');
  assert.equal(after?.certainty, 'unknown');
});

test('multi-stage recovery: an interrupted upload resumes from its container and publishes once (Task P)', { skip: !RUN }, async () => {
  const { targetId, accountId } = await seedPublishingTarget();
  let uploadCalls = 0, publishCalls = 0;
  // A deterministic multi-stage fake provider that records intent BEFORE each side effect.
  async function runStages(owner: OpOwner, crashAfterUpload: boolean) {
    // Stage 1: prepare (idempotent, local).
    const prep = await recordIntent({ workspaceId: WS, publicationId: targetId, provider: 'facebook', accountId, opKey: 'prepare', opType: 'local_prepare', seq: 1, owner });
    if (prep?.created) await completeOperation(targetId, prep.op.id, { state: 'succeeded', certainty: 'executed' }, owner);
    // Stage 2: upload/create container — only actually calls the provider if no container yet.
    const up = await recordIntent({ workspaceId: WS, publicationId: targetId, provider: 'facebook', accountId, opKey: 'upload', opType: 'upload_init', seq: 2, owner });
    let container = up?.op.external_ref ?? (await getOperation(targetId, 'upload'))?.external_ref ?? null;
    if (!container) { uploadCalls++; container = 'CONTAINER_X'; await setExternalRef(targetId, up!.op.id, container, owner); }
    if (crashAfterUpload) return; // simulate worker death right after the container is durably persisted
    await completeOperation(targetId, up!.op.id, { state: 'succeeded', certainty: 'executed', externalRef: container }, owner);
    // Stage 3: publish — once.
    const pub = await recordIntent({ workspaceId: WS, publicationId: targetId, provider: 'facebook', accountId, opKey: 'publish', opType: 'publish', seq: 3, owner });
    if (pub?.op.state !== 'succeeded') { publishCalls++; await completeOperation(targetId, pub!.op.id, { state: 'succeeded', certainty: 'executed' }, owner); }
  }

  const owner1: OpOwner = { workerId: 'worker-1', leaseToken: (await q<{ lease_token: string }>(`SELECT lease_token FROM publication_targets WHERE id=$1`, [targetId])).rows[0].lease_token };
  await runStages(owner1, true);  // crashes after the container is persisted

  // Recovery re-mints the lease (new owner); resume must NOT repeat the upload.
  const newToken = uuid();
  await q(`UPDATE publication_targets SET lease_owner='worker-2', lease_token=$2 WHERE id=$1`, [targetId, newToken]);
  await runStages({ workerId: 'worker-2', leaseToken: newToken }, false);

  assert.equal(uploadCalls, 1, 'container created exactly once across the interruption');
  assert.equal(publishCalls, 1, 'published exactly once');
  assert.equal((await q(`SELECT count(*)::int n FROM provider_operations WHERE publication_id=$1 AND op_key='upload'`, [targetId])).rows[0].n, 1);
  assert.equal((await getOperation(targetId, 'publish'))?.state, 'succeeded');
});
