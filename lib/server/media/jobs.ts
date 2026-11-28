import { randomUUID } from 'node:crypto';
import { q, logEvent } from '../db';
import { getStorage, type StorageAdapter } from '../storage/index';
import { loadObject } from './access';
import { createImageRendition, createVideoRendition, reserveRenditionFor, type ImagePreset, type VideoPreset } from './renditions';
import { MediaRejected } from './inspect';
import type { MediaObject } from './ingest';

// ─────────────────────────────────────────────────────────────────────────────
// Durable media processing worker (Task L). media_processing_jobs is a lease-owned,
// crash-recoverable queue modelled on the Phase-04 publishing engine but lighter:
// a media transform is SAFE to repeat because the source object is immutable and
// the output is content-addressed + idempotent (createImageRendition /
// createVideoRendition coalesce on UNIQUE(workspace,source,spec_digest) and dedup
// identical output bytes). So recovery just makes a job runnable again; a job whose
// result object already committed before a crash completes with no re-render.
//
// One live job per rendition (UNIQUE(workspace,rendition_id)) → single-flight:
// concurrent duplicate requests coalesce. Every authoritative transition is fenced
// on (lease_owner, lease_token) so a worker whose lease expired can never complete
// or fail a job a recovery worker has since taken. This queue NEVER makes an
// external provider call — it may run while social publishing is disabled.
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_LEASE_MS = 120_000;
const RETRY_BACKOFF_MS = [5_000, 30_000, 120_000];

export type JobLease = { workerId: string; leaseToken: string; leaseMs?: number };
export type JobRow = {
  id: string; workspace_id: string; rendition_id: string; source_object_id: string; kind: string;
  status: string; attempt_count: number; max_attempts: number; lease_owner: string | null; lease_token: string | null;
};

/** Enqueue (or coalesce onto) a durable job to produce a preset rendition of a
 *  committed source object. Returns the (possibly pre-existing) job + rendition id. */
export async function enqueueRendition(input: { workspaceId: string; source: MediaObject; preset: ImagePreset | VideoPreset }): Promise<{ jobId: string; renditionId: string }> {
  const rendition = await reserveRenditionFor(input.workspaceId, input.source, input.preset);
  const jobId = randomUUID();
  await q(`INSERT INTO media_processing_jobs(id,workspace_id,rendition_id,source_object_id,kind,status)
           VALUES($1,$2,$3,$4,$5,'queued') ON CONFLICT (workspace_id,rendition_id) DO NOTHING`,
    [jobId, input.workspaceId, rendition.id, input.source.id, input.source.media_kind]);
  const row = (await q<{ id: string; status: string }>(
    `SELECT id,status FROM media_processing_jobs WHERE workspace_id=$1 AND rendition_id=$2`, [input.workspaceId, rendition.id])).rows[0];
  // A previously exhausted/canceled job asked for again becomes runnable once more.
  if (row.status === 'failed' || row.status === 'canceled')
    await q(`UPDATE media_processing_jobs SET status='queued',attempt_count=0,next_attempt_at=NULL,error_message=NULL,updated_at=now() WHERE id=$1`, [row.id]);
  return { jobId: row.id, renditionId: rendition.id };
}

/** Atomically claim ONE due job under a fresh fenced lease (FOR UPDATE SKIP LOCKED
 *  → at most one worker claims a given row). Returns the lease to present on every
 *  later write, or null if none is due. */
export async function claimDueJob(workerId: string, leaseMs = DEFAULT_LEASE_MS): Promise<{ id: string; leaseToken: string } | null> {
  const r = await q<{ id: string; lease_token: string }>(
    `UPDATE media_processing_jobs j SET status='claimed',lease_owner=$1,lease_token=gen_random_uuid(),
        lease_expires_at=now()+make_interval(secs=>$2::float/1000.0),heartbeat_at=now(),
        attempt_count=j.attempt_count+1,next_attempt_at=NULL,stage='claimed',updated_at=now()
      WHERE j.id=(SELECT t.id FROM media_processing_jobs t
          WHERE t.status IN ('queued','retry_wait') AND (t.next_attempt_at IS NULL OR t.next_attempt_at<=now())
          ORDER BY t.created_at FOR UPDATE OF t SKIP LOCKED LIMIT 1)
      RETURNING j.id,j.lease_token`, [workerId, leaseMs]);
  const row = r.rows[0];
  return row ? { id: row.id, leaseToken: row.lease_token } : null;
}

/** Renew a running job's lease (fenced). False if the lease is no longer ours. */
export async function heartbeatJob(jobId: string, lease: JobLease): Promise<boolean> {
  const r = await q(`UPDATE media_processing_jobs SET heartbeat_at=now(),lease_expires_at=now()+make_interval(secs=>$4::float/1000.0)
     WHERE id=$1 AND lease_owner=$2 AND lease_token=$3 AND status IN ('claimed','processing')`,
    [jobId, lease.workerId, lease.leaseToken, lease.leaseMs ?? DEFAULT_LEASE_MS]);
  return (r.rowCount ?? 0) > 0;
}

/** Recover jobs abandoned by a dead/slow worker (expired lease). Fenced grab → at
 *  most one recovery worker per row; the job is simply made runnable again (safe,
 *  because processing is idempotent). Returns the number recovered. */
export async function recoverStaleJobs(limit = 10): Promise<number> {
  const stale = (await q<{ id: string }>(
    `SELECT id FROM media_processing_jobs WHERE status IN ('claimed','processing') AND lease_expires_at<now() ORDER BY lease_expires_at LIMIT $1`, [limit])).rows;
  let n = 0;
  for (const { id } of stale) {
    const g = await q(`UPDATE media_processing_jobs SET status='queued',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,next_attempt_at=now(),stage='recovered',updated_at=now()
       WHERE id=$1 AND status IN ('claimed','processing') AND lease_expires_at<now()`, [id]);
    if ((g.rowCount ?? 0) > 0) n++;
  }
  return n;
}

export type ProcessOutcome = 'completed' | 'retry_wait' | 'failed' | 'skipped';

/** Process a claimed job: run the idempotent rendition pipeline, then record the
 *  outcome under a FENCED transition. A worker whose lease expired mid-run cannot
 *  complete or fail the job — its fenced update matches 0 rows and it returns
 *  'skipped', leaving the recovery/new owner authoritative. */
export async function processJob(jobId: string, lease: JobLease, storage: StorageAdapter = getStorage()): Promise<ProcessOutcome> {
  const job = (await q<JobRow>(`SELECT id,workspace_id,rendition_id,source_object_id,kind,status,attempt_count,max_attempts,lease_owner,lease_token
     FROM media_processing_jobs WHERE id=$1`, [jobId])).rows[0];
  if (!job || job.lease_owner !== lease.workerId || job.lease_token !== lease.leaseToken || !['claimed', 'processing'].includes(job.status))
    return 'skipped';
  await q(`UPDATE media_processing_jobs SET status='processing',stage='render',updated_at=now()
     WHERE id=$1 AND lease_owner=$2 AND lease_token=$3 AND status='claimed'`, [jobId, lease.workerId, lease.leaseToken]);

  const source = await loadObject(job.workspace_id, job.source_object_id);
  const rendition = (await q<{ preset: string }>(`SELECT preset FROM media_renditions WHERE id=$1 AND workspace_id=$2`, [job.rendition_id, job.workspace_id])).rows[0];

  try {
    if (!source || source.status !== 'committed') throw new MediaRejected('source object missing or not committed');
    if (!rendition) throw new MediaRejected('rendition identity row missing');
    const src = source as unknown as MediaObject;
    if (job.kind === 'image') await createImageRendition({ workspaceId: job.workspace_id, source: src, preset: rendition.preset as ImagePreset }, storage);
    else await createVideoRendition({ workspaceId: job.workspace_id, source: src, preset: rendition.preset as VideoPreset }, storage);
  } catch (e) {
    const msg = (e instanceof MediaRejected ? e.message : 'processing failed').slice(0, 300);
    const exhausted = job.attempt_count >= job.max_attempts;
    const next = RETRY_BACKOFF_MS[Math.min(job.attempt_count - 1, RETRY_BACKOFF_MS.length - 1)] ?? 120_000;
    const r = await q(
      `UPDATE media_processing_jobs SET status=$4,stage='error',error_message=$5,lease_expires_at=NULL,
         next_attempt_at=CASE WHEN $4='retry_wait' THEN now()+make_interval(secs=>$6::float/1000.0) ELSE NULL END,updated_at=now()
       WHERE id=$1 AND lease_owner=$2 AND lease_token=$3 AND status='processing'`,
      [jobId, lease.workerId, lease.leaseToken, exhausted ? 'failed' : 'retry_wait', msg, next]);
    if ((r.rowCount ?? 0) === 0) return 'skipped'; // lease lost — recovery owns it now
    await logEvent(job.workspace_id, 'media.job.failed', `${job.kind} ${exhausted ? 'failed' : 'retry'}: ${msg}`, job.rendition_id).catch(() => {});
    return exhausted ? 'failed' : 'retry_wait';
  }

  // Fenced completion — only the current lease owner may mark the job done.
  const done = await q(`UPDATE media_processing_jobs SET status='completed',stage='done',error_message=NULL,lease_expires_at=NULL,updated_at=now()
     WHERE id=$1 AND lease_owner=$2 AND lease_token=$3 AND status='processing'`, [jobId, lease.workerId, lease.leaseToken]);
  if ((done.rowCount ?? 0) === 0) return 'skipped'; // lease lost after the (idempotent) output committed — new owner finalizes
  await logEvent(job.workspace_id, 'media.job.completed', `${job.kind} ${rendition!.preset}`, job.rendition_id).catch(() => {});
  return 'completed';
}

/** Claim + process one due job as `workerId`. Returns the outcome, or null if none due. */
export async function runOneJob(workerId: string, leaseMs = DEFAULT_LEASE_MS, storage: StorageAdapter = getStorage()): Promise<ProcessOutcome | null> {
  const claim = await claimDueJob(workerId, leaseMs);
  if (!claim) return null;
  return processJob(claim.id, { workerId, leaseToken: claim.leaseToken, leaseMs }, storage);
}
