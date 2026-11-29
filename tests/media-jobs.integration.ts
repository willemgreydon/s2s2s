import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { ingestImageBytes, ingestVideoFile } from '../lib/server/media/ingest';
import { enqueueRendition, claimDueJob, processJob, recoverStaleJobs, runOneJob } from '../lib/server/media/jobs';

const execFileP = promisify(execFile);
// Durable media worker (Task L) against real Postgres + local store. Per-run UUIDs
// so reruns against an accumulating DB never collide (obs 207); ffmpeg cases are
// skipped, not faked, when the binary is absent (obs 198).
let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';
const vskip = skip ? skip : ffmpeg ? false : 'ffmpeg not available';

const id = { ws: randomUUID(), user: randomUUID() };
const tag = randomUUID().slice(0, 8);
let root: string, store: LocalStorage, clipDir: string, clip: string;
const img = (seed: number) => sharp({ create: { width: 400, height: 300, channels: 3, background: { r: seed % 255, g: 40, b: 80 } } }).jpeg().toBuffer();
const ingest = (seed: number) => img(seed).then(b => ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: b }, store).then(r => r.object));
const lease = (workerId: string, leaseToken: string) => ({ workerId, leaseToken, leaseMs: 120_000 });
const jobStatus = (jid: string) => q<{ status: string; attempt_count: number; lease_owner: string | null }>(`SELECT status,attempt_count,lease_owner FROM media_processing_jobs WHERE id=$1`, [jid]).then(r => r.rows[0]);
const forceDue = (jid: string) => q(`UPDATE media_processing_jobs SET next_attempt_at=now()-interval '1 second' WHERE id=$1`, [jid]);

before(async () => {
  if (!RUN) return;
  root = await mkdtemp(join(tmpdir(), 's2s2s-jobs-'));
  const cfg: MediaConfig = { backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 32 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  store = new LocalStorage(cfg);
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'J')`, [id.ws, `jobs-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x')`, [id.user, `jobs-${tag}@t.example`]);
  if (ffmpeg) {
    clipDir = await mkdtemp(join(tmpdir(), 's2s2s-jclip-'));
    clip = join(clipDir, 'src.mp4');
    await execFileP('ffmpeg', ['-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
  }
});
after(async () => { if (RUN) { await rm(root, { recursive: true, force: true }); if (clipDir) await rm(clipDir, { recursive: true, force: true }); await q(`DELETE FROM workspaces WHERE id=$1`, [id.ws]); await pool.end(); } });
// claimDueJob/runOneJob draw from a global due-queue — isolate each test's jobs so
// a leftover queued job from a prior case can't be claimed in its place. The global
// queue also means integration files MUST run serially (test:integration uses
// --test-concurrency=1): a concurrently-running file's due job would otherwise be
// claimed here, leaving ours queued. Do not re-parallelize.
beforeEach(async () => { if (RUN) await q(`DELETE FROM media_processing_jobs WHERE workspace_id=$1`, [id.ws]); });

test('duplicate transformation requests coalesce to one job + one rendition (single-flight)', { skip }, async () => {
  const source = await ingest(1);
  const a = await enqueueRendition({ workspaceId: id.ws, source, preset: 'thumbnail' });
  const b = await enqueueRendition({ workspaceId: id.ws, source, preset: 'thumbnail' });
  assert.equal(a.jobId, b.jobId, 'same job');
  assert.equal(a.renditionId, b.renditionId, 'same rendition identity');
  const n = (await q<{ c: number }>(`SELECT count(*)::int c FROM media_processing_jobs WHERE workspace_id=$1 AND rendition_id=$2`, [id.ws, a.renditionId])).rows[0].c;
  assert.equal(n, 1);
});

test('concurrent claims: exactly one worker wins a single due job', { skip }, async () => {
  const source = await ingest(2);
  await enqueueRendition({ workspaceId: id.ws, source, preset: 'thumbnail' });
  const [c1, c2] = await Promise.all([claimDueJob('w1'), claimDueJob('w2')]);
  assert.equal([c1, c2].filter(Boolean).length, 1, 'exactly one claim succeeds');
});

test('successful image processing completes the job and links a verified result', { skip }, async () => {
  const source = await ingest(3);
  const { jobId, renditionId } = await enqueueRendition({ workspaceId: id.ws, source, preset: 'preview' });
  const outcome = await runOneJob('w-img', 120_000, store);
  // (runOneJob claims the globally-oldest due job; in this isolated ws it is ours)
  assert.equal(outcome, 'completed');
  assert.equal((await jobStatus(jobId)).status, 'completed');
  const r = (await q<{ result_object_id: string | null }>(`SELECT result_object_id FROM media_renditions WHERE id=$1`, [renditionId])).rows[0];
  assert.ok(r.result_object_id, 'rendition linked a result object');
  const obj = (await q<{ storage_key: string; content_digest: string; media_kind: string }>(`SELECT storage_key,content_digest,media_kind FROM media_objects WHERE id=$1`, [r.result_object_id])).rows[0];
  assert.equal(obj.media_kind, 'image');
  assert.ok(await store.verifyObjectIntegrity(obj.storage_key, obj.content_digest));
});

test('successful video processing (poster) completes the job', { skip: vskip }, async () => {
  const { object: source } = await ingestVideoFile({ workspaceId: id.ws, userId: id.user, path: clip }, store);
  const { jobId, renditionId } = await enqueueRendition({ workspaceId: id.ws, source, preset: 'poster' });
  const claim = await claimDueJobMine(jobId);
  const outcome = await processJob(jobId, lease('w-mine', claim), store);
  assert.equal(outcome, 'completed');
  const r = (await q<{ result_object_id: string | null }>(`SELECT result_object_id FROM media_renditions WHERE id=$1`, [renditionId])).rows[0];
  assert.ok(r.result_object_id);
});

test('expired lease is recovered and the job becomes runnable again', { skip }, async () => {
  const source = await ingest(5);
  const { jobId } = await enqueueRendition({ workspaceId: id.ws, source, preset: 'thumbnail' });
  const claim = await claimDueJob('w-dead');
  assert.ok(claim);
  await q(`UPDATE media_processing_jobs SET lease_expires_at=now()-interval '1 minute' WHERE id=$1`, [jobId]);
  assert.equal(await recoverStaleJobs(), 1);
  assert.equal((await jobStatus(jobId)).status, 'queued');
  const outcome = await runOneJob('w-live', 120_000, store);
  assert.equal(outcome, 'completed');
});

test('a stale worker cannot complete a job a recovery pass reclaimed (fenced)', { skip }, async () => {
  const source = await ingest(6);
  const { jobId } = await enqueueRendition({ workspaceId: id.ws, source, preset: 'thumbnail' });
  const staleToken = (await q<{ lease_token: string }>(`UPDATE media_processing_jobs SET status='claimed',lease_owner='w-stale',lease_token=gen_random_uuid(),lease_expires_at=now()-interval '1 minute',attempt_count=1 WHERE id=$1 RETURNING lease_token`, [jobId])).rows[0].lease_token;
  await recoverStaleJobs(); // reclaims → queued, lease cleared
  const outcome = await processJob(jobId, lease('w-stale', staleToken), store);
  assert.equal(outcome, 'skipped', 'the stale worker is rejected by fencing');
  assert.notEqual((await jobStatus(jobId)).status, 'completed');
});

test('output already committed before a crash: recovery completes without re-render', { skip }, async () => {
  const source = await ingest(7);
  const { jobId, renditionId } = await enqueueRendition({ workspaceId: id.ws, source, preset: 'preview' });
  // First run produces the result object.
  await runOneJob('w1', 120_000, store);
  const firstResult = (await q<{ result_object_id: string }>(`SELECT result_object_id FROM media_renditions WHERE id=$1`, [renditionId])).rows[0].result_object_id;
  // Simulate a crash AFTER the output committed but before the job was finalized.
  await q(`UPDATE media_processing_jobs SET status='processing',lease_owner='w-crashed',lease_token=gen_random_uuid(),lease_expires_at=now()-interval '1 minute' WHERE id=$1`, [jobId]);
  assert.equal(await recoverStaleJobs(), 1);
  const outcome = await runOneJob('w2', 120_000, store);
  assert.equal(outcome, 'completed');
  const secondResult = (await q<{ result_object_id: string }>(`SELECT result_object_id FROM media_renditions WHERE id=$1`, [renditionId])).rows[0].result_object_id;
  assert.equal(secondResult, firstResult, 'idempotent — same result object, no duplicate');
});

test('processing failure retries, then exhausts to failed', { skip }, async () => {
  const source = await ingest(8);
  const { jobId } = await enqueueRendition({ workspaceId: id.ws, source, preset: 'thumbnail' });
  // Corrupt the source bytes so the integrity-checked pipeline refuses to process.
  await writeFile(join(root, source.storage_key), Buffer.from('corrupted source bytes'));
  let last = '';
  for (let i = 0; i < 3; i++) { last = String(await runOneJob(`w-fail-${i}`, 120_000, store)); await forceDue(jobId); }
  const st = await jobStatus(jobId);
  assert.equal(st.status, 'failed', 'exhausted retries end in failed');
  assert.ok(['retry_wait', 'failed'].includes(last));
});

/** Claim THIS job specifically (deterministic for video, which can't run twice fast). */
async function claimDueJobMine(jobId: string): Promise<string> {
  return (await q<{ lease_token: string }>(
    `UPDATE media_processing_jobs SET status='claimed',lease_owner='w-mine',lease_token=gen_random_uuid(),
       lease_expires_at=now()+interval '2 minutes',heartbeat_at=now(),attempt_count=attempt_count+1 WHERE id=$1 RETURNING lease_token`, [jobId])).rows[0].lease_token;
}
