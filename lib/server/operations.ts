import { randomUUID } from 'node:crypto';
import { q } from './db';

/**
 * Durable multi-stage provider operation journal (Phase 05; the Phase-04 handover
 * item). A logical publication may need several external operations (upload →
 * container → process → publish → verify). Each is a durable row keyed by a
 * worker-independent `op_key`, so a NEW execution attempt resumes from persisted
 * intermediate evidence instead of repeating a side effect (AUTH-13). See
 * docs/engineering/PUBLISHING-ENGINE.md (multi-stage journal).
 *
 * Fencing: an operation mutation is authorized ONLY while the caller still owns
 * the publication's current lease (reusing the Phase-04 fence). A stale worker
 * whose lease was superseded cannot overwrite a newer authoritative state.
 */

export type OpOwner = { workerId: string; leaseToken: string };
export type OpType = 'local_prepare' | 'remote_inspect' | 'upload_init' | 'media_prepare' | 'remote_process' | 'publish' | 'verify' | 'reconcile';
export type OpState = 'intended' | 'in_progress' | 'succeeded' | 'failed' | 'ambiguous';
export type Certainty = 'executed' | 'not_executed' | 'unknown';

export type Operation = {
  id: string; workspace_id: string; publication_id: string; provider: string; account_id: string;
  op_key: string; op_type: OpType; seq: number; state: OpState; certainty: Certainty | null;
  external_ref: string | null; result_meta: Record<string, unknown>;
};

const OWN = `EXISTS (SELECT 1 FROM publication_targets p WHERE p.id = $PUB AND p.lease_owner = $OWNER AND p.lease_token = $TOKEN AND p.status='publishing')`;

/**
 * Record durable INTENT for an operation BEFORE the external call, idempotent on
 * (publication_id, op_key): a resumed attempt that finds the row returns it
 * unchanged. Only the current publication owner may create intent. Returns the
 * row (existing or new), or null if the caller does not own the lease.
 */
export async function recordIntent(o: {
  workspaceId: string; publicationId: string; provider: string; accountId: string;
  opKey: string; opType: OpType; seq: number; dependsOn?: string | null;
  requestFingerprint?: string | null; idempotencyKey?: string | null; owner: OpOwner; attemptId?: string | null;
}): Promise<{ op: Operation; created: boolean } | null> {
  const existing = await getOperation(o.publicationId, o.opKey);
  if (existing) return { op: existing, created: false }; // resume: never repeat intent
  const id = randomUUID();
  const ins = await q<{ id: string }>(
    `INSERT INTO provider_operations(id,workspace_id,publication_id,attempt_id,provider,account_id,op_key,op_type,seq,
        depends_on,request_fingerprint,idempotency_key,state,lease_owner,lease_token)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'intended',$13,$14
       WHERE EXISTS (SELECT 1 FROM publication_targets p WHERE p.id=$3 AND p.lease_owner=$13 AND p.lease_token=$14 AND p.status='publishing')
     ON CONFLICT (publication_id,op_key) DO NOTHING
     RETURNING id`,
    [id, o.workspaceId, o.publicationId, o.attemptId ?? null, o.provider, o.accountId, o.opKey, o.opType, o.seq,
     o.dependsOn ?? null, o.requestFingerprint ?? null, o.idempotencyKey ?? null, o.owner.workerId, o.owner.leaseToken]);
  if (!ins.rows[0]) {
    const race = await getOperation(o.publicationId, o.opKey); // a concurrent insert, or not the owner
    return race ? { op: race, created: false } : null;
  }
  return { op: (await getOperation(o.publicationId, o.opKey))!, created: true };
}

export async function getOperation(publicationId: string, opKey: string): Promise<Operation | null> {
  return (await q<Operation>(
    `SELECT id,workspace_id,publication_id,provider,account_id,op_key,op_type,seq,state,certainty,external_ref,result_meta
       FROM provider_operations WHERE publication_id=$1 AND op_key=$2`, [publicationId, opKey])).rows[0] ?? null;
}

export async function listOperations(publicationId: string): Promise<Operation[]> {
  return (await q<Operation>(
    `SELECT id,workspace_id,publication_id,provider,account_id,op_key,op_type,seq,state,certainty,external_ref,result_meta
       FROM provider_operations WHERE publication_id=$1 ORDER BY seq, created_at`, [publicationId])).rows;
}

function fenced(sql: string, publicationId: string, owner: OpOwner, params: unknown[]) {
  return q(sql.replace('$PUB', '$1').replace('$OWNER', '$2').replace('$TOKEN', '$3'), [publicationId, owner.workerId, owner.leaseToken, ...params]);
}

/** Mark an operation in progress (fenced to the current owner). */
export async function markInProgress(publicationId: string, opId: string, owner: OpOwner): Promise<boolean> {
  const r = await fenced(
    `UPDATE provider_operations SET state='in_progress', lease_owner=$2, lease_token=$3, updated_at=now()
      WHERE id=$4 AND ${OWN}`, publicationId, owner, [opId]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Persist a provider-returned external id (upload session / container / asset id)
 * as soon as it is known, so a later attempt can discover the checkpoint. Fenced.
 */
export async function setExternalRef(publicationId: string, opId: string, externalRef: string, owner: OpOwner): Promise<boolean> {
  const r = await fenced(
    `UPDATE provider_operations SET external_ref=$4, updated_at=now() WHERE id=$5 AND ${OWN}`,
    publicationId, owner, [externalRef, opId]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Complete an operation. An ambiguous outcome (`state='ambiguous'`, certainty
 * 'unknown') is NEVER later treated as safe-to-repeat — continuation must verify
 * (Task P). Fenced on current ownership; a stale worker's write is rejected.
 */
export async function completeOperation(
  publicationId: string, opId: string,
  o: { state: OpState; certainty?: Certainty; externalRef?: string | null; resultMeta?: Record<string, unknown> },
  owner: OpOwner,
): Promise<boolean> {
  const r = await fenced(
    `UPDATE provider_operations SET state=$4, certainty=$5, external_ref=COALESCE($6, external_ref),
        result_meta=$7, completed_at=now(), updated_at=now() WHERE id=$8 AND ${OWN}`,
    publicationId, owner,
    [o.state, o.certainty ?? null, o.externalRef ?? null, JSON.stringify(o.resultMeta ?? {}), opId]);
  return (r.rowCount ?? 0) > 0;
}
