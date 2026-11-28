import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import type { PoolClient } from 'pg';
import { pool, q, logEvent } from './db';
import { openAccountToken, capabilityGate, requiredCapability } from './credentials';
import { assertPublishingEnabled } from './env';
import { getStorage, type StorageAdapter } from './storage/index';
import { materializeAndVerify, type Materialized } from './media/access';
import { authorizeProviderFetch } from './media/delivery';
import { composeCaption } from '../shared/providers';
import { type Certainty, type FailureCode, disposition, retryPlan, MAX_ATTEMPTS } from '../shared/execution';

// ─────────────────────────────────────────────────────────────────────────────
// Durable publishing execution engine (Phase 04).
//
// Every publication is an obligation; every execution has a lease owner; every
// attempt leaves an immutable attempt row; every confirmed publication has a
// receipt; every uncertain outcome stays explicit and is NEVER blind-retried.
//
// Fail-closed is enforced twice: `deps.enabled` guards the engine, and the REAL
// provider adapters additionally call assertPublishingEnabled() right before any
// network I/O — so real provider traffic is impossible without PUBLISHING_ENABLED
// even if the engine is wired wrong. Tests inject fake adapters + enabled:true;
// they exercise the engine without touching the env kill-switch (see Task H/DI).
// ─────────────────────────────────────────────────────────────────────────────

export type Target = {
  id: string; workspace_id: string; content_id: string; revision_id: string;
  variant_id: string; approval_id: string; account_id: string; provider: string;
  provider_account_id: string; encrypted_token: string; expires_at: string | null;
  caption: string; hashtags: string[]; status: string;
  attempt_count: number; lease_owner: string | null; lease_token: string | null;
  cancel_requested_at: string | null; account_status: string; revoked_at: string | null;
};
export type Asset = {
  id: string; name: string; mime_type: string;
  storage_path: string | null; pinned_digest: string | null;
  object_id: string | null;
  obj_backend: string | null; obj_key: string | null; obj_digest: string | null; obj_mime: string | null; obj_status: string | null;
};
/** An asset whose approved bytes have been verified and materialized to a controlled
 *  temp file; the provider is handed exactly these bytes (no re-open, no TOCTOU). */
export type ReadyAsset = Asset & { localPath: string; verifiedMime: string };
export type Receipt = { remoteId: string; url?: string; providerPublishedAt?: string };

export class ProviderError extends Error {
  constructor(
    message: string,
    public code: FailureCode,
    public certainty: Certainty,
    public retryAfterMs?: number,
  ) { super(message); }
}

export type ExecContext = { target: Target; assets: ReadyAsset[]; token: string };
export type InspectResult = { published: true; receipt: Receipt } | { published: false } | 'inconclusive';
export interface ProviderAdapter {
  name: string;
  supportsReconcile: boolean;               // unknown stays false — never default to supported
  execute(ctx: ExecContext): Promise<Receipt>;
  inspect?(ctx: ExecContext): Promise<InspectResult>;
}

export type Deps = { workerId: string; leaseToken: string; enabled: boolean; leaseMs?: number; adapters?: Record<string, ProviderAdapter> };

const DEFAULT_LEASE_MS = 120_000; // > the longest single operation (IG ~90s) — see PUBLISHING-ENGINE.md

// ── Transactional helpers ──────────────────────────────────────────────────────
async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
async function emitOutbox(c: PoolClient, ws: string, type: string, aggregateId: string, correlationId: string, payload: Record<string, unknown>) {
  await c.query(
    `INSERT INTO outbox_events(id,workspace_id,aggregate_id,type,correlation_id,payload) VALUES($1,$2,$3,$4,$5,$6)`,
    [crypto.randomUUID(), ws, aggregateId, type, correlationId, JSON.stringify(payload)]);
}
/** Fenced authoritative write: only the current valid lease owner may transition
 *  a publishing row. Returns true iff this worker still owns the lease (EXEC-03). */
async function fencedUpdate(c: PoolClient, targetId: string, deps: Deps, set: string, params: unknown[]): Promise<boolean> {
  const r = await c.query(
    `UPDATE publication_targets SET ${set} WHERE id=$1 AND lease_owner=$2 AND lease_token=$3 AND status='publishing'`,
    [targetId, deps.workerId, deps.leaseToken, ...params]);
  return (r.rowCount ?? 0) > 0;
}

// ── Canonical byte-level asset integrity + materialization (Task O) ─────────────
/**
 * Resolve each approved asset to the EXACT bytes that were approved, verify them
 * independently, and materialize them into controlled temp files the adapter will
 * dispatch. Resolution order is strict:
 *   • object_id set  → the immutable canonical object is authoritative. A missing,
 *                      tombstoned or digest-mismatched object BLOCKS publication —
 *                      we NEVER fall back to the mutable legacy storage_path.
 *   • object_id NULL → the one executable legacy-compatibility path, held to the
 *                      SAME guarantee (read-once + digest assertion), not a weaker
 *                      "the file exists" check.
 * A missing/invalid pinned digest always blocks (closes the Phase 03 fail-open).
 * Materialization reads the bytes once while hashing and asserts the hash — the
 * file handed to the adapter IS the file that was verified (no TOCTOU reopen).
 */
async function verifyAndMaterialize(assets: Asset[], storage: StorageAdapter): Promise<{ ready: ReadyAsset[]; cleanup: () => Promise<void> }> {
  const mats: Materialized[] = [];
  const cleanup = async () => { for (const m of mats) await m.cleanup().catch(() => {}); };
  try {
    const ready: ReadyAsset[] = [];
    for (const a of assets) {
      if (!a.pinned_digest || !/^[a-f0-9]{64}$/.test(a.pinned_digest))
        throw new ProviderError(`Asset ${a.name} has no verifiable pinned digest; reconcile media before publishing`, 'ASSET_INTEGRITY_FAILED', 'not_executed');
      let mat: Materialized;
      if (a.object_id) {
        if (!a.obj_key || a.obj_status !== 'committed')
          throw new ProviderError(`Asset ${a.name}: canonical media object is missing or not committed`, 'ASSET_INTEGRITY_FAILED', 'not_executed');
        if (a.obj_digest !== a.pinned_digest)
          throw new ProviderError(`Asset ${a.name}: canonical object digest does not match the approved digest`, 'ASSET_INTEGRITY_FAILED', 'not_executed');
        try { mat = await materializeAndVerify(() => storage.createReadStream(a.obj_key!), a.pinned_digest, a.obj_mime ?? a.mime_type); }
        catch { throw new ProviderError(`Asset ${a.name} failed canonical byte integrity verification`, 'ASSET_INTEGRITY_FAILED', 'not_executed'); }
      } else {
        if (!a.storage_path)
          throw new ProviderError(`Asset ${a.name} has neither a canonical object nor a storage path`, 'ASSET_INTEGRITY_FAILED', 'not_executed');
        try { mat = await materializeAndVerify(() => createReadStream(a.storage_path!), a.pinned_digest, a.mime_type); }
        catch { throw new ProviderError(`Asset ${a.name} bytes are missing, unreadable or changed since approval`, 'ASSET_INTEGRITY_FAILED', 'not_executed'); }
      }
      mats.push(mat);
      ready.push({ ...a, localPath: mat.path, verifiedMime: mat.mimeType });
    }
    return { ready, cleanup };
  } catch (e) { await cleanup(); throw e; }
}

// ── Real provider adapters (network boundary; env kill-switch enforced here) ────
async function parseGraph(response: Response, certainty: Certainty) {
  const data = await response.json().catch(() => ({} as Record<string, unknown>));
  const err = (data as { error?: { message?: string; code?: number } }).error;
  if (!response.ok || err) {
    const message = (err?.message || `Meta HTTP ${response.status}`).toString().slice(0, 300);
    if (response.status === 401 || err?.code === 190) throw new ProviderError(message, 'AUTHORIZATION_REQUIRED', 'not_executed');
    if (response.status === 429) throw new ProviderError(message, 'RATE_LIMITED', 'not_executed');
    if (response.status >= 500) throw new ProviderError(message, 'PROVIDER_UNAVAILABLE', certainty);
    throw new ProviderError(message, 'VALIDATION_FAILED', 'not_executed');
  }
  return data as Record<string, unknown>;
}
function metaFetch(url: string, init: RequestInit, certainty: Certainty) {
  return fetch(url, init).then(r => parseGraph(r, certainty)).catch(e => {
    if (e instanceof ProviderError) throw e;
    // A thrown fetch (reset/timeout) AFTER a request was dispatched is ambiguous.
    const timeout = (e as Error)?.name === 'TimeoutError' || /abort/i.test(String((e as Error)?.message));
    throw new ProviderError(`network: ${String((e as Error)?.message).slice(0, 200)}`, timeout ? 'TIMEOUT' : 'NETWORK_ERROR', certainty);
  });
}
const facebookAdapter: ProviderAdapter = {
  name: 'facebook', supportsReconcile: false,
  async execute({ target, assets, token }) {
    assertPublishingEnabled();
    const version = process.env.META_GRAPH_VERSION || 'v27.0';
    const base = `https://graph.facebook.com/${version}/${encodeURIComponent(target.provider_account_id)}`;
    const caption = composeCaption(target.caption, target.hashtags);
    if (assets.length > 1) throw new ProviderError('Facebook adapter supports at most one image', 'UNSUPPORTED_CAPABILITY', 'not_executed');
    if (!assets.length) {
      const json = await metaFetch(`${base}/feed`, { method: 'POST', body: new URLSearchParams({ message: caption, access_token: token }), signal: AbortSignal.timeout(30000) }, 'unknown');
      if (typeof json.id !== 'string') throw new ProviderError('Meta returned no post id', 'RESPONSE_INVALID', 'unknown');
      return { remoteId: json.id };
    }
    if (!['image/jpeg', 'image/png'].includes(assets[0].verifiedMime)) throw new ProviderError('Facebook image must be JPEG or PNG', 'UNSUPPORTED_CAPABILITY', 'not_executed');
    const form = new FormData();
    // The verified bytes materialized at preflight — not a re-open of storage (no TOCTOU).
    form.set('source', new Blob([new Uint8Array(await readFile(assets[0].localPath))], { type: assets[0].verifiedMime }), assets[0].name);
    form.set('caption', caption); form.set('access_token', token);
    const json = await metaFetch(`${base}/photos`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) }, 'unknown');
    if (typeof json.post_id !== 'string' && typeof json.id !== 'string') throw new ProviderError('No Facebook receipt', 'RESPONSE_INVALID', 'unknown');
    return { remoteId: String(json.post_id || json.id) };
  },
};
const linkedinAdapter: ProviderAdapter = {
  name: 'linkedin', supportsReconcile: false,
  async execute({ target, assets, token }) {
    assertPublishingEnabled();
    if (assets.length) throw new ProviderError('LinkedIn media requires an upload workflow; text-only supported', 'UNSUPPORTED_CAPABILITY', 'not_executed');
    const author = target.provider_account_id.startsWith('urn:') ? target.provider_account_id : `urn:li:person:${target.provider_account_id}`;
    let response: Response;
    try {
      response = await fetch('https://api.linkedin.com/rest/posts', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
          'LinkedIn-Version': process.env.LINKEDIN_VERSION || '202609', 'X-Restli-Protocol-Version': '2.0.0' },
        body: JSON.stringify({ author, commentary: composeCaption(target.caption, target.hashtags), visibility: 'PUBLIC',
          distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false }),
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      const timeout = (e as Error)?.name === 'TimeoutError';
      throw new ProviderError(`network: ${String((e as Error)?.message).slice(0, 200)}`, timeout ? 'TIMEOUT' : 'NETWORK_ERROR', 'unknown');
    }
    if (!response.ok) {
      const code: FailureCode = response.status === 401 ? 'AUTHORIZATION_REQUIRED' : response.status === 429 ? 'RATE_LIMITED' : response.status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'VALIDATION_FAILED';
      throw new ProviderError(`LinkedIn HTTP ${response.status}: ${(await response.text()).slice(0, 250)}`, code, code === 'PROVIDER_UNAVAILABLE' ? 'unknown' : 'not_executed');
    }
    const id = response.headers.get('x-restli-id');
    if (!id) throw new ProviderError('LinkedIn returned no X-RestLi-Id', 'RESPONSE_INVALID', 'unknown');
    return { remoteId: id };
  },
};
const instagramAdapter: ProviderAdapter = {
  name: 'instagram', supportsReconcile: false,
  async execute({ target, assets, token }) {
    assertPublishingEnabled();
    if (assets.length !== 1 || !['image/jpeg', 'image/png'].includes(assets[0].verifiedMime))
      throw new ProviderError('Instagram adapter requires exactly one JPEG/PNG image', 'UNSUPPORTED_CAPABILITY', 'not_executed');
    const asset = assets[0];
    if (!asset.object_id)
      throw new ProviderError('Instagram requires a canonical media object for provider-fetch delivery', 'UNSUPPORTED_CAPABILITY', 'not_executed');
    // Scoped, bounded provider-fetch grant for the EXACT approved object (Task N).
    let imageUrl: string;
    try { imageUrl = (await authorizeProviderFetch({ workspaceId: target.workspace_id, objectId: asset.object_id, publicationTargetId: target.id, accountId: target.account_id })).url; }
    catch { throw new ProviderError('Instagram requires PUBLIC_MEDIA_BASE_URL (public HTTPS) for provider-fetch delivery', 'UNSUPPORTED_CAPABILITY', 'not_executed'); }
    const version = process.env.META_GRAPH_VERSION || 'v27.0';
    const base = `https://graph.facebook.com/${version}`;
    const created = await metaFetch(`${base}/${encodeURIComponent(target.provider_account_id)}/media`,
      { method: 'POST', body: new URLSearchParams({ image_url: imageUrl, caption: composeCaption(target.caption, target.hashtags), access_token: token }), signal: AbortSignal.timeout(30000) }, 'not_executed');
    const containerId = created.id;
    if (typeof containerId !== 'string') throw new ProviderError('Instagram did not return a media container id', 'RESPONSE_INVALID', 'not_executed');
    let ready = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise(r => setTimeout(r, 3000));
      const status = await metaFetch(`${base}/${encodeURIComponent(containerId)}?${new URLSearchParams({ fields: 'status_code', access_token: token })}`, { signal: AbortSignal.timeout(15000) }, 'not_executed');
      if (status.status_code === 'FINISHED') { ready = true; break; }
      if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') throw new ProviderError(`Instagram media processing: ${status.status_code}`, 'VALIDATION_FAILED', 'not_executed');
    }
    if (!ready) throw new ProviderError(`Container ${containerId} not ready`, 'OPERATION_AMBIGUOUS', 'unknown');
    const result = await metaFetch(`${base}/${encodeURIComponent(target.provider_account_id)}/media_publish`,
      { method: 'POST', body: new URLSearchParams({ creation_id: containerId, access_token: token }), signal: AbortSignal.timeout(30000) }, 'unknown');
    if (typeof result.id !== 'string') throw new ProviderError('Instagram provided no publication id', 'RESPONSE_INVALID', 'unknown');
    return { remoteId: result.id };
  },
};
export const REAL_ADAPTERS: Record<string, ProviderAdapter> = { facebook: facebookAdapter, instagram: instagramAdapter, linkedin: linkedinAdapter };

// ── Loading + fencing primitives ────────────────────────────────────────────────
const SELECT_TARGET = `SELECT p.id,p.workspace_id,p.content_id,p.revision_id,p.variant_id,p.approval_id,p.account_id,
    a.provider,a.provider_account_id,a.encrypted_token,a.expires_at,a.status AS account_status,
    COALESCE(v.caption_override,r.caption) AS caption,COALESCE(v.hashtags_override,r.hashtags) AS hashtags,
    p.status,p.attempt_count,p.lease_owner,p.lease_token,p.cancel_requested_at,d.revoked_at
  FROM publication_targets p
  JOIN accounts a ON a.id=p.account_id AND a.workspace_id=p.workspace_id
  JOIN content_revisions r ON r.id=p.revision_id AND r.workspace_id=p.workspace_id
  JOIN content_variants v ON v.id=p.variant_id AND v.workspace_id=p.workspace_id
  JOIN approval_decisions d ON d.id=p.approval_id AND d.workspace_id=p.workspace_id
  WHERE p.id=$1`;

async function loadAssets(revisionId: string): Promise<Asset[]> {
  return (await q<Asset>(`SELECT a.id,a.name,a.mime_type,a.storage_path,ra.digest AS pinned_digest,
      a.object_id,o.storage_backend AS obj_backend,o.storage_key AS obj_key,o.content_digest AS obj_digest,
      o.mime_type AS obj_mime,o.status AS obj_status
    FROM revision_assets ra JOIN assets a ON a.id=ra.asset_id
    LEFT JOIN media_objects o ON o.id=a.object_id AND o.workspace_id=ra.workspace_id
    WHERE ra.revision_id=$1 ORDER BY ra.position`, [revisionId])).rows;
}
/** Reconcile/inspect reads only remote state, never bytes — wrap raw assets so the
 *  adapter contract is satisfied without materializing anything. */
const asReady = (a: Asset): ReadyAsset => ({ ...a, localPath: '', verifiedMime: a.obj_mime ?? a.mime_type });

/**
 * Atomically claim ONE due, fully-bound, approved, uncanceled publication and
 * mint a fresh lease (owner + fencing token + expiry). SELECT … FOR UPDATE SKIP
 * LOCKED guarantees at most one worker claims a given row (EXEC-02). Returns the
 * lease the caller must present on every subsequent write, or null if none due.
 */
export async function claimDue(workerId: string, leaseMs = DEFAULT_LEASE_MS): Promise<{ id: string; leaseToken: string; attemptNo: number } | null> {
  const r = await q<{ id: string; lease_token: string; attempt_count: number }>(
    `UPDATE publication_targets p SET
       status='publishing', attempted_at=now(), lease_owner=$1, lease_token=gen_random_uuid(),
       lease_expires_at=now() + make_interval(secs => $2::float/1000.0), heartbeat_at=now(),
       attempt_count=p.attempt_count+1, stage='preflight', next_attempt_at=NULL
     WHERE p.id = (
       SELECT t.id FROM publication_targets t
         JOIN accounts a ON a.id=t.account_id AND a.workspace_id=t.workspace_id
         JOIN approval_decisions d ON d.id=t.approval_id AND d.workspace_id=t.workspace_id
       WHERE t.status IN ('scheduled','retry_wait') AND t.scheduled_at<=now()
         AND (t.next_attempt_at IS NULL OR t.next_attempt_at<=now())
         AND t.cancel_requested_at IS NULL
         AND t.revision_id IS NOT NULL AND t.variant_id IS NOT NULL AND t.approval_id IS NOT NULL
         AND d.revoked_at IS NULL AND a.status='connected'
       ORDER BY t.scheduled_at, t.id
       FOR UPDATE OF t SKIP LOCKED LIMIT 1)
     RETURNING p.id, p.lease_token, p.attempt_count`,
    [workerId, leaseMs]);
  const row = r.rows[0];
  return row ? { id: row.id, leaseToken: row.lease_token, attemptNo: row.attempt_count } : null;
}

/** Renew this worker's lease during a long operation (fenced). */
export async function heartbeat(targetId: string, deps: Deps, leaseMs = DEFAULT_LEASE_MS): Promise<boolean> {
  const r = await q(`UPDATE publication_targets SET heartbeat_at=now(), lease_expires_at=now() + make_interval(secs => $4::float/1000.0)
     WHERE id=$1 AND lease_owner=$2 AND lease_token=$3 AND status='publishing'`,
    [targetId, deps.workerId, deps.leaseToken, leaseMs]);
  return (r.rowCount ?? 0) > 0;
}

// ── The execution entrypoint ─────────────────────────────────────────────────────
/**
 * Execute a claimed publication. The caller (worker or test harness) owns the
 * lease returned by claimDue and passes it in `deps`. Side effects are bounded by
 * provider timeouts; every outcome is persisted as an attempt + a state
 * transition in one transaction, with a receipt on confirmed success.
 */
export async function executePublication(targetId: string, deps: Deps): Promise<void> {
  if (deps.enabled !== true)
    throw new Error('PUBLISHING_DISABLED: engine refused (deps.enabled must be true; the worker derives this from PUBLISHING_ENABLED)');
  const adapters = deps.adapters ?? REAL_ADAPTERS;
  const target = (await q<Target>(SELECT_TARGET, [targetId])).rows[0];
  if (!target) throw new Error('Publication not found');
  if (target.status !== 'publishing' || target.lease_owner !== deps.workerId || target.lease_token !== deps.leaseToken)
    return; // lease lost or not ours — abort silently without side effects (EXEC-03)

  const attemptNo = target.attempt_count;
  const correlationId = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  await q(`INSERT INTO publication_attempts(id,workspace_id,target_id,attempt_no,worker_id,lease_token,stage,correlation_id)
           VALUES($1,$2,$3,$4,$5,$6,'preflight',$7)`,
    [attemptId, target.workspace_id, targetId, attemptNo, deps.workerId, deps.leaseToken, correlationId]);

  const stageRef = { value: 'preflight' };
  // Terminal/non-runnable transition in one tx: attempt outcome + state + outbox.
  const settle = async (status: string, code: FailureCode | null, certainty: Certainty | null, detail: string, nextAt?: number | null) => {
    await tx(async c => {
      const owns = await fencedUpdate(c, targetId, deps,
        `status=$4,failure_code=$5,error_message=$6,completed_at=now(),stage=$7,next_attempt_at=$8`,
        [status, code, detail.slice(0, 700), stageRef.value, nextAt ? new Date(nextAt).toISOString() : null]);
      if (!owns) return; // superseded — the newer owner is authoritative
      await c.query(`UPDATE publication_attempts SET outcome=$2,failure_code=$3,certainty=$4,detail=$5,completed_at=now(),stage=$6 WHERE id=$1`,
        [attemptId, status, code, certainty, detail.slice(0, 700), stageRef.value]);
      await emitOutbox(c, target.workspace_id, status === 'blocked' ? 'publication.blocked' : status === 'retry_wait' ? 'publication.retry.scheduled' : status === 'needs_reconcile' ? 'publication.reconciliation.required' : 'publication.failed',
        targetId, correlationId, { provider: target.provider, code, certainty, attemptNo });
      if (status === 'needs_reauth')
        await c.query(`UPDATE accounts SET status='needs_reauth' WHERE id=$1 AND workspace_id=$2`, [target.account_id, target.workspace_id]);
    });
    await logEvent(target.workspace_id, 'publication.failed', `${target.provider}: ${status}${code ? ` (${code})` : ''}`, targetId).catch(() => {});
  };

  let assetCleanup: () => Promise<void> = async () => {}; // removes materialized temp bytes whatever the outcome
  try {
    // ── Preflight (centralized; repeated here, not trusted from schedule time) ──
    if (target.cancel_requested_at) { // caught before any dispatch → clean cancel
      await settle('canceled', 'CANCELED', 'not_executed', 'Canceled before dispatch');
      return;
    }
    if (target.revoked_at) { await settle('blocked', 'APPROVAL_INVALID', 'not_executed', 'Approval revoked before dispatch'); return; }
    if (target.account_status !== 'connected') { await settle('needs_reauth', 'AUTHORIZATION_REQUIRED', 'not_executed', `Account ${target.account_status}`); return; }
    if (target.expires_at && new Date(target.expires_at).getTime() <= Date.now()) { await settle('needs_reauth', 'AUTHORIZATION_REQUIRED', 'not_executed', 'Connection token expired'); return; }
    const adapter = adapters[target.provider];
    if (!adapter) { await settle('failed', 'UNSUPPORTED_CAPABILITY', 'not_executed', `No adapter for ${target.provider}`); return; }
    const { ready: assets, cleanup } = await verifyAndMaterialize(await loadAssets(target.revision_id), getStorage()); // throws ASSET_INTEGRITY_FAILED on any integrity/canonical-resolution failure
    assetCleanup = cleanup;

    // ── Capability gate (Task O): an account with registry evidence may only run
    //    an operation it has VERIFIED support for. Legacy accounts (no evidence)
    //    keep Phase-04 behavior — the one documented compatibility boundary. ──
    const gate = await capabilityGate(target.account_id, requiredCapability(target.provider, assets.length));
    if (gate?.block) { await settle('blocked', 'UNSUPPORTED_CAPABILITY', 'not_executed', `capability ${gate.state}: ${gate.reason}`); return; }

    // ── Dispatch boundary: after this point an external side effect may exist ──
    stageRef.value = 'dispatching';
    if (!(await heartbeat(targetId, deps, deps.leaseMs))) return; // lease lost before dispatch — safe, no call
    await q(`UPDATE publication_attempts SET stage='dispatching' WHERE id=$1`, [attemptId]);
    let token: string;
    try { token = openAccountToken(target).token; }
    catch { await settle('needs_reauth', 'AUTHORIZATION_REQUIRED', 'not_executed', 'Account credential could not be opened'); return; }
    const receipt = await adapter.execute({ target, assets, token });

    // ── Confirmed success: receipt + state + outbox in ONE transaction ──
    stageRef.value = 'done';
    const committed = await tx(async c => {
      const owns = await fencedUpdate(c, targetId, deps, `status='published',completed_at=now(),remote_id=$4,error_message=NULL,stage='done',failure_code=NULL`, [receipt.remoteId]);
      if (!owns) return false; // lease lost after a confirmed external publish — a recovery pass will reconcile from the receipt we skip here
      await c.query(`INSERT INTO publication_receipts(id,workspace_id,target_id,attempt_id,provider,account_id,remote_id,remote_url,evidence_source,provider_published_at)
                     VALUES($1,$2,$3,$4,$5,$6,$7,$8,'provider_confirmed',$9) ON CONFLICT (target_id) DO NOTHING`,
        [crypto.randomUUID(), target.workspace_id, targetId, attemptId, target.provider, target.account_id, receipt.remoteId, receipt.url ?? null, receipt.providerPublishedAt ?? null]);
      await c.query(`UPDATE publication_attempts SET outcome='published',stage='done',completed_at=now() WHERE id=$1`, [attemptId]);
      await emitOutbox(c, target.workspace_id, 'publication.published', targetId, correlationId, { provider: target.provider, remoteId: receipt.remoteId, attemptNo });
      const pending = await c.query(`SELECT 1 FROM publication_targets WHERE content_id=$1 AND status<>'published' LIMIT 1`, [target.content_id]);
      if (pending.rowCount === 0) await c.query(`UPDATE content SET status='published' WHERE id=$1`, [target.content_id]);
      return true;
    });
    if (committed) await logEvent(target.workspace_id, 'publication.published', `${target.provider}: ${receipt.remoteId}`, targetId).catch(() => {});
  } catch (e) {
    const code: FailureCode = e instanceof ProviderError ? e.code : 'INTERNAL_ERROR';
    const certainty: Certainty = e instanceof ProviderError ? e.certainty : (stageRef.value === 'dispatching' ? 'unknown' : 'not_executed');
    const disp = disposition(code, certainty);
    const msg = e instanceof Error ? e.message : String(e);
    let nextAt: number | null = null;
    if (disp === 'retry_wait') {
      const plan = retryPlan(attemptNo, { retryAfterMs: e instanceof ProviderError ? e.retryAfterMs : undefined });
      if (plan.retry) nextAt = plan.nextAt!;
      else { await settle('failed', code, certainty, `Retries exhausted after ${attemptNo} attempts: ${msg}`); return; }
    }
    await settle(disp, code, certainty, msg, nextAt);
  } finally {
    await assetCleanup();
  }
}

// ── Stale-lease recovery (Task M) ───────────────────────────────────────────────
/**
 * Recover publications abandoned by a dead/slow worker: a 'publishing' row whose
 * lease has expired. Concurrency-safe — the grab UPDATE is fenced on the expired
 * lease so at most one recovery worker takes each row. The recovery decision is
 * driven by DURABLE evidence (receipt + last attempt stage), never a guess:
 *   • receipt present               → finalize 'published' (Case E)
 *   • last attempt reached dispatch → 'needs_reconcile' — dispatch may have
 *                                     published; NEVER auto-republish (Case D)
 *   • only preflight reached        → re-eligible 'retry_wait' now (Cases A/B)
 * Returns the number of rows recovered.
 */
export async function recoverStaleLeases(workerId: string, leaseMs = DEFAULT_LEASE_MS, limit = 10): Promise<number> {
  const stale = (await q<{ id: string }>(
    `SELECT id FROM publication_targets WHERE status='publishing' AND lease_expires_at < now()
     ORDER BY lease_expires_at LIMIT $1`, [limit])).rows;
  let recovered = 0;
  for (const { id } of stale) {
    const grabbed = await tx(async c => {
      const g = await c.query<{ workspace_id: string; attempt_count: number }>(
        `UPDATE publication_targets SET lease_owner=$2, lease_token=gen_random_uuid(),
           lease_expires_at=now() + make_interval(secs => $3::float/1000.0)
         WHERE id=$1 AND status='publishing' AND lease_expires_at < now()
         RETURNING workspace_id, attempt_count`, [id, workerId, leaseMs]);
      const row = g.rows[0];
      if (!row) return false; // a live owner or another recovery worker took it
      const hasReceipt = (await c.query(`SELECT 1 FROM publication_receipts WHERE target_id=$1`, [id])).rowCount! > 0;
      const last = (await c.query<{ stage: string }>(`SELECT stage FROM publication_attempts WHERE target_id=$1 ORDER BY attempt_no DESC LIMIT 1`, [id])).rows[0];
      await c.query(`UPDATE publication_attempts SET outcome='lease_lost',completed_at=now() WHERE target_id=$1 AND outcome IS NULL`, [id]);
      let status: string, type: string;
      if (hasReceipt) { status = 'published'; type = 'publication.published'; await c.query(`UPDATE publication_targets SET status='published',completed_at=now() WHERE id=$1`, [id]); }
      else if (last && ['dispatching', 'verifying', 'done'].includes(last.stage)) {
        status = 'needs_reconcile'; type = 'publication.reconciliation.required';
        await c.query(`UPDATE publication_targets SET status='needs_reconcile',error_message='Worker lost after dispatch; outcome unknown — reconcile before retry' WHERE id=$1`, [id]);
      } else {
        status = row.attempt_count >= MAX_ATTEMPTS ? 'needs_reconcile' : 'retry_wait';
        type = status === 'retry_wait' ? 'publication.retry.scheduled' : 'publication.reconciliation.required';
        await c.query(`UPDATE publication_targets SET status=$2,next_attempt_at=now(),lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL WHERE id=$1`, [id, status]);
      }
      await emitOutbox(c, row.workspace_id, 'worker.lease.expired', id, crypto.randomUUID(), { recoveredBy: workerId, resolvedTo: status });
      await emitOutbox(c, row.workspace_id, type, id, crypto.randomUUID(), { via: 'recovery' });
      return true;
    });
    if (grabbed) recovered++;
  }
  return recovered;
}

// ── Reconciliation (Task L) ──────────────────────────────────────────────────────
export type ReconcileOutcome = 'CONFIRMED_PUBLISHED' | 'CONFIRMED_NOT_EXECUTED' | 'INCONCLUSIVE' | 'UNSUPPORTED';
/**
 * Determine the real outcome of an uncertain ('needs_reconcile') publication via
 * the provider's inspect capability. This is NOT another publish attempt. A
 * provider that cannot look operations up returns UNSUPPORTED (an actionable
 * operator status) — capability is never assumed (EXEC-05).
 */
export async function attemptReconcile(targetId: string, deps: Deps): Promise<ReconcileOutcome> {
  const adapters = deps.adapters ?? REAL_ADAPTERS;
  const target = (await q<Target>(SELECT_TARGET, [targetId])).rows[0];
  if (!target || target.status !== 'needs_reconcile') return 'INCONCLUSIVE';
  const adapter = adapters[target.provider];
  if (!adapter?.supportsReconcile || !adapter.inspect) return 'UNSUPPORTED';
  const assets = (await loadAssets(target.revision_id)).map(asReady);
  const token = openAccountToken(target).token;
  const result = await adapter.inspect({ target, assets, token });
  if (result === 'inconclusive') return 'INCONCLUSIVE';
  const corr = crypto.randomUUID();
  if (result.published) {
    await tx(async c => {
      await c.query(`UPDATE publication_targets SET status='published',completed_at=now(),remote_id=$2,error_message=NULL WHERE id=$1 AND status='needs_reconcile'`, [targetId, result.receipt.remoteId]);
      await c.query(`INSERT INTO publication_receipts(id,workspace_id,target_id,provider,account_id,remote_id,remote_url,evidence_source)
                     VALUES($1,$2,$3,$4,$5,$6,$7,'reconciled') ON CONFLICT (target_id) DO NOTHING`,
        [crypto.randomUUID(), target.workspace_id, targetId, target.provider, target.account_id, result.receipt.remoteId, result.receipt.url ?? null]);
      await emitOutbox(c, target.workspace_id, 'publication.reconciled', targetId, corr, { outcome: 'CONFIRMED_PUBLISHED' });
      await emitOutbox(c, target.workspace_id, 'publication.published', targetId, corr, { via: 'reconcile', remoteId: result.receipt.remoteId });
    });
    return 'CONFIRMED_PUBLISHED';
  }
  // Confirmed NOT executed — safe to make runnable again if attempts remain.
  await tx(async c => {
    const runnable = target.attempt_count < MAX_ATTEMPTS ? 'retry_wait' : 'failed';
    await c.query(`UPDATE publication_targets SET status=$2,next_attempt_at=now(),error_message=NULL WHERE id=$1 AND status='needs_reconcile'`, [targetId, runnable]);
    await emitOutbox(c, target.workspace_id, 'publication.reconciled', targetId, corr, { outcome: 'CONFIRMED_NOT_EXECUTED', resolvedTo: runnable });
  });
  return 'CONFIRMED_NOT_EXECUTED';
}
