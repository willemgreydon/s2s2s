import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pool, q } from '../lib/server/db';
import { encrypt } from '../lib/server/security';
import {
  claimDue, executePublication, recoverStaleLeases, attemptReconcile,
  type ProviderAdapter, type Deps, ProviderError,
} from '../lib/server/publisher';
import { MAX_ATTEMPTS } from '../lib/shared/execution';

// Phase 04 failure-injection suite. Real disposable Postgres (DATABASE_URL) with
// migrations applied; a deterministic in-memory fake provider stands in for all
// external operations (the real env kill-switch is untouched — see Task H). No
// network traffic, no real credentials.
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const tag = uuid().slice(0, 8);
const WS = uuid(), USER = uuid(), ACC = uuid();
let tmp: string;

// ── Deterministic fake provider ────────────────────────────────────────────────
type Scenario =
  | { kind: 'success'; remoteId: string }
  | { kind: 'lost'; remoteId: string }                       // publishes remotely, loses the response (ambiguous)
  | { kind: 'fail'; code: ProviderError['code']; certainty: ProviderError['certainty'] }
  | { kind: 'not_executed' };                                // provably did not send
const scenarios = new Map<string, Scenario>();
const remoteLog = new Map<string, string>();                 // targetId -> remote id "that actually published"
let executeCalls = 0;
const defaultScenario: Scenario = { kind: 'success', remoteId: 'ok' };

function fakeAdapter(provider: string): ProviderAdapter {
  return {
    name: provider, supportsReconcile: true,
    async execute({ target }) {
      executeCalls++;
      const s = scenarios.get(target.id) ?? defaultScenario;
      if (s.kind === 'success') return { remoteId: s.remoteId };
      if (s.kind === 'lost') { remoteLog.set(target.id, s.remoteId); throw new ProviderError('response lost', 'OPERATION_AMBIGUOUS', 'unknown'); }
      if (s.kind === 'not_executed') throw new ProviderError('refused before send', 'PROVIDER_UNAVAILABLE', 'not_executed');
      throw new ProviderError('scenario fail', s.code, s.certainty);
    },
    async inspect({ target }) {
      const r = remoteLog.get(target.id);
      return r ? { published: true as const, receipt: { remoteId: r } } : { published: false as const };
    },
  };
}
const ADAPTERS = { facebook: fakeAdapter('facebook'), linkedin: fakeAdapter('linkedin') };
const deps = (workerId: string, leaseToken = ''): Deps => ({ workerId, leaseToken, enabled: true, adapters: ADAPTERS, leaseMs: 120_000 });

/** claim + execute one job as `worker`; returns the claimed target id (or null). */
async function runOnce(worker: string): Promise<string | null> {
  const c = await claimDue(worker);
  if (!c) return null;
  await executePublication(c.id, { ...deps(worker), leaseToken: c.leaseToken });
  return c.id;
}

// ── Seed one fully-bound, approved, due publication target ───────────────────────
async function seedTarget(opts: { provider?: string; asset?: 'valid' | 'null' | 'mismatch'; duePast?: boolean; contentId?: string } = {}) {
  const provider = opts.provider ?? 'facebook';
  const cid = opts.contentId ?? uuid(), rid = uuid(), vid = uuid(), rrid = uuid(), aid = uuid(), tid = uuid();
  if (!opts.contentId) {
    await q(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status) VALUES($1,$2,'T','hello',ARRAY['x'],'approved')`, [cid, WS]);
  }
  await q(`INSERT INTO content_revisions(id,workspace_id,content_id,rev_no,title,caption,hashtags,payload_digest)
           VALUES($1,$2,$3,(SELECT COALESCE(MAX(rev_no),0)+1 FROM content_revisions WHERE content_id=$3),'T','hello',ARRAY['x'],'d')`, [rid, WS, cid]);
  await q(`UPDATE content SET current_revision_id=$2 WHERE id=$1`, [cid, rid]);
  await q(`INSERT INTO content_variants(id,workspace_id,revision_id,provider,artifact_digest) VALUES($1,$2,$3,$4,'v')`, [vid, WS, rid, provider]);
  await q(`INSERT INTO review_requests(id,workspace_id,content_id,revision_id,destination_account_ids,status) VALUES($1,$2,$3,$4,ARRAY[$5]::uuid[],'APPROVED')`, [rrid, WS, cid, rid, ACC]);
  await q(`INSERT INTO approval_decisions(id,workspace_id,review_request_id,revision_id,decision) VALUES($1,$2,$3,$4,'APPROVED')`, [aid, WS, rrid, rid]);
  await q(`INSERT INTO approval_accounts(workspace_id,approval_id,account_id) VALUES($1,$2,$3)`, [WS, aid, ACC]);
  if (opts.asset) {
    const asid = uuid();
    const bytes = Buffer.from(`img-${tid}`);
    const realDigest = createHash('sha256').update(bytes).digest('hex');
    const path = join(tmp, `${asid}.jpg`);
    await writeFile(path, bytes);
    await q(`INSERT INTO assets(id,content_id,workspace_id,name,mime_type,storage_path,bytes,content_digest) VALUES($1,$2,$3,'a.jpg','image/jpeg',$4,$5,$6)`,
      [asid, cid, WS, path, bytes.length, realDigest]);
    const pinned = opts.asset === 'null' ? null : opts.asset === 'mismatch' ? 'f'.repeat(64) : realDigest;
    await q(`INSERT INTO revision_assets(workspace_id,revision_id,asset_id,position,digest) VALUES($1,$2,$3,0,$4)`, [WS, rid, asid, pinned]);
  }
  const when = opts.duePast === false ? new Date(Date.now() + 3600_000).toISOString() : new Date(Date.now() - 60_000).toISOString();
  await q(`INSERT INTO publication_targets(id,workspace_id,content_id,account_id,revision_id,variant_id,approval_id,status,scheduled_at,idempotency_key)
           VALUES($1,$2,$3,$4,$5,$6,$7,'scheduled',$8,$9)`, [tid, WS, cid, ACC, rid, vid, aid, when, uuid()]);
  return { tid, cid, rid, vid, aid };
}
const status = async (tid: string) => (await q<{ status: string; next_attempt_at: string | null; attempt_count: number; failure_code: string | null }>(
  `SELECT status,next_attempt_at,attempt_count,failure_code FROM publication_targets WHERE id=$1`, [tid])).rows[0];

before(async () => {
  if (!RUN) return;
  tmp = await mkdtemp(join(tmpdir(), 's2s2s-pub-'));
  await q(`INSERT INTO workspaces(id,slug,name) VALUES($1,$2,'P')`, [WS, `p-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'x')`, [USER, `p-${tag}@t.example`]);
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,status)
           VALUES($1,$2,'facebook',$3,'FB',$4,'connected')`, [ACC, WS, `pa-${tag}`, encrypt('fake-token')]);
});
after(async () => {
  if (!RUN) return;
  await q('DELETE FROM workspaces WHERE id=$1', [WS]);
  await rm(tmp, { recursive: true, force: true });
  await pool.end();
});
beforeEach(async () => {
  scenarios.clear(); remoteLog.clear(); executeCalls = 0;
  if (!RUN) return;
  // Isolate each test: claimDue() is a global queue, so wipe this workspace's
  // content (cascades to revisions/variants/targets/attempts/receipts/approvals).
  // The global queue also requires integration files to run serially
  // (test:integration uses --test-concurrency=1) — a concurrent file's due target
  // could otherwise be claimed by this file's claimDue(). Do not re-parallelize.
  await q(`DELETE FROM content WHERE workspace_id=$1`, [WS]);
  await q(`DELETE FROM outbox_events WHERE workspace_id=$1`, [WS]);
});

// ── A — Concurrent claims: exactly one worker wins ───────────────────────────────
test('A: two workers claiming one due job — exactly one succeeds', { skip }, async () => {
  const { tid } = await seedTarget();
  const [a, b] = await Promise.all([claimDue('w1'), claimDue('w2')]);
  const winners = [a, b].filter(Boolean);
  assert.equal(winners.length, 1, 'exactly one claim wins');
  assert.equal(winners[0]!.id, tid);
  assert.equal((await claimDue('w3')), null, 'no second claim of a publishing row');
});

// ── Lease fencing + happy path → receipt + outbox ────────────────────────────────
test('P/happy: confirmed publish writes published + receipt + outbox atomically', { skip }, async () => {
  const { tid } = await seedTarget();
  scenarios.set(tid, { kind: 'success', remoteId: 'R-100' });
  await runOnce('w1');
  assert.equal((await status(tid)).status, 'published');
  const receipt = (await q(`SELECT remote_id,evidence_source FROM publication_receipts WHERE target_id=$1`, [tid])).rows[0];
  assert.equal(receipt.remote_id, 'R-100');
  assert.equal(receipt.evidence_source, 'provider_confirmed');
  const ev = (await q(`SELECT type FROM outbox_events WHERE aggregate_id=$1 ORDER BY created_at`, [tid])).rows.map(r => r.type);
  assert.ok(ev.includes('publication.published'), 'outbox event committed with state');
});

test('B: a stale worker cannot overwrite authoritative state (fencing)', { skip }, async () => {
  const { tid } = await seedTarget();
  const c = await claimDue('w1');
  // A superseded worker presents a wrong lease token — its write must be rejected.
  await executePublication(c!.id, { ...deps('stale-worker', uuid()), enabled: true });
  assert.equal((await status(tid)).status, 'publishing', 'stale worker left the row untouched');
  // The real owner completes it.
  scenarios.set(tid, { kind: 'success', remoteId: 'R-ok' });
  await executePublication(c!.id, { ...deps('w1'), leaseToken: c!.leaseToken });
  assert.equal((await status(tid)).status, 'published');
});

// ── C — Crash before dispatch: conclusive non-execution → re-eligible, no ambiguity
test('C: crash after claim but before dispatch recovers to retry_wait (no ambiguity)', { skip }, async () => {
  const { tid } = await seedTarget();
  await claimDue('w1');                                       // claimed; worker "dies" before executing
  await q(`UPDATE publication_targets SET lease_expires_at=now()-interval '1 min' WHERE id=$1`, [tid]);
  assert.equal(await recoverStaleLeases('recovery'), 1);
  assert.equal((await status(tid)).status, 'retry_wait', 'preflight-only crash is safely re-eligible');
});

// ── D — Crash after dispatch: outcome unknown → needs_reconcile, never republish ──
test('D: crash after dispatch recovers to needs_reconcile (never auto-publishes)', { skip }, async () => {
  const { tid } = await seedTarget();
  const c = await claimDue('w1');
  await q(`INSERT INTO publication_attempts(id,workspace_id,target_id,attempt_no,worker_id,lease_token,stage,correlation_id)
           VALUES($1,$2,$3,1,'w1',$4,'dispatching',$5)`, [uuid(), WS, tid, c!.leaseToken, uuid()]);
  await q(`UPDATE publication_targets SET lease_expires_at=now()-interval '1 min' WHERE id=$1`, [tid]);
  await recoverStaleLeases('recovery');
  assert.equal((await status(tid)).status, 'needs_reconcile');
});

// ── E — Provider success then lost response: reconcile finds it, no duplicate ─────
test('E: lost-response outcome is ambiguous then reconciles to published (one send)', { skip }, async () => {
  const { tid } = await seedTarget();
  scenarios.set(tid, { kind: 'lost', remoteId: 'R-LOST-42' });
  await runOnce('w1');
  assert.equal((await status(tid)).status, 'needs_reconcile', 'ambiguous — not auto-retried');
  assert.equal(executeCalls, 1, 'no blind re-send');
  const outcome = await attemptReconcile(tid, deps('reconciler'));
  assert.equal(outcome, 'CONFIRMED_PUBLISHED');
  assert.equal((await status(tid)).status, 'published');
  assert.equal(executeCalls, 1, 'reconcile did not execute again');
  const r = (await q(`SELECT remote_id,evidence_source FROM publication_receipts WHERE target_id=$1`, [tid])).rows[0];
  assert.equal(r.remote_id, 'R-LOST-42');
  assert.equal(r.evidence_source, 'reconciled');
});

// ── F — Provider success then persistence failure: receipt present, row stuck ─────
test('F: a confirmed receipt with a stuck publishing row recovers to published', { skip }, async () => {
  const { tid } = await seedTarget();
  await claimDue('w1');                                       // row is now 'publishing' with a live lease
  await q(`INSERT INTO publication_receipts(id,workspace_id,target_id,provider,account_id,remote_id,evidence_source)
           VALUES($1,$2,$3,'facebook',$4,'R-SAVED','provider_confirmed')`, [uuid(), WS, tid, ACC]);
  await q(`UPDATE publication_targets SET lease_expires_at=now()-interval '1 min' WHERE id=$1`, [tid]);
  await recoverStaleLeases('recovery');
  assert.equal((await status(tid)).status, 'published', 'finalized from durable receipt, no re-send');
  assert.equal(executeCalls, 0);
});

// ── G — Safe retry + bounded exhaustion ──────────────────────────────────────────
test('G: a proven non-execution schedules a bounded retry and eventually exhausts', { skip }, async () => {
  const { tid } = await seedTarget();
  scenarios.set(tid, { kind: 'not_executed' });
  await runOnce('w1');
  const s1 = await status(tid);
  assert.equal(s1.status, 'retry_wait');
  assert.ok(s1.next_attempt_at && new Date(s1.next_attempt_at).getTime() > Date.now(), 'next attempt is in the future');
  // Exhaust: jump to the last allowed attempt and fail once more.
  await q(`UPDATE publication_targets SET attempt_count=$2, next_attempt_at=now()-interval '1s', scheduled_at=now()-interval '1 min' WHERE id=$1`, [tid, MAX_ATTEMPTS - 1]);
  await runOnce('w1');
  assert.equal((await status(tid)).status, 'failed', 'terminal exhaustion is observable');
});

// ── H — Ambiguous timeout: no blind retry ────────────────────────────────────────
test('H: a timeout after possible dispatch is ambiguous, never retried', { skip }, async () => {
  const { tid } = await seedTarget();
  scenarios.set(tid, { kind: 'fail', code: 'TIMEOUT', certainty: 'unknown' });
  await runOnce('w1');
  const s = await status(tid);
  assert.equal(s.status, 'needs_reconcile');
  assert.equal(s.next_attempt_at, null, 'no retry scheduled for an unknown outcome');
});

// ── J — Cancellation ─────────────────────────────────────────────────────────────
test('J: cancellation before claim prevents execution; during preflight it settles canceled', { skip }, async () => {
  const before = await seedTarget();
  await q(`UPDATE publication_targets SET cancel_requested_at=now() WHERE id=$1`, [before.tid]);
  assert.equal(await claimDue('w1'), null, 'a cancel-requested row is not claimable');
  // A cancel that lands after claim but before dispatch is honoured at preflight.
  const during = await seedTarget();
  const c = await claimDue('w1');
  await q(`UPDATE publication_targets SET cancel_requested_at=now() WHERE id=$1`, [during.tid]);
  await executePublication(c!.id, { ...deps('w1'), leaseToken: c!.leaseToken });
  assert.equal((await status(during.tid)).status, 'canceled');
  assert.equal(executeCalls, 0, 'no provider call for a canceled publication');
});

// ── K — Approval revocation blocks dispatch ──────────────────────────────────────
test('K: a revoked approval blocks dispatch at preflight', { skip }, async () => {
  const { tid, aid } = await seedTarget();
  const c = await claimDue('w1');
  await q(`UPDATE approval_decisions SET revoked_at=now() WHERE id=$1`, [aid]);
  await executePublication(c!.id, { ...deps('w1'), leaseToken: c!.leaseToken });
  assert.equal((await status(tid)).status, 'blocked');
  assert.equal(executeCalls, 0);
});

// ── L — Asset integrity (incl. the Phase 03 NULL-digest regression) ──────────────
test('L: missing/invalid asset digests block execution with no provider call', { skip }, async () => {
  for (const asset of ['null', 'mismatch'] as const) {
    executeCalls = 0;
    const { tid } = await seedTarget({ asset });
    await runOnce('w1');
    const s = await status(tid);
    assert.equal(s.status, 'blocked', `${asset} digest must block`);
    assert.equal(s.failure_code, 'ASSET_INTEGRITY_FAILED');
    assert.equal(executeCalls, 0, `${asset}: no provider request after integrity failure`);
  }
  // Control: a valid pinned digest with matching bytes publishes.
  const ok = await seedTarget({ asset: 'valid' });
  scenarios.set(ok.tid, { kind: 'success', remoteId: 'R-IMG' });
  await runOnce('w1');
  assert.equal((await status(ok.tid)).status, 'published');
});

// ── N — Independent destinations ─────────────────────────────────────────────────
test('N: one destination publishing does not alter another on the same content', { skip }, async () => {
  const cid = uuid();
  await q(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status) VALUES($1,$2,'T','hello',ARRAY['x'],'approved')`, [cid, WS]);
  const good = await seedTarget({ contentId: cid });
  const bad = await seedTarget({ contentId: cid });
  scenarios.set(good.tid, { kind: 'success', remoteId: 'R-GOOD' });
  scenarios.set(bad.tid, { kind: 'fail', code: 'RATE_LIMITED', certainty: 'not_executed' });
  await runOnce('w1'); await runOnce('w1');
  assert.equal((await status(good.tid)).status, 'published');
  assert.equal((await status(bad.tid)).status, 'retry_wait');
});

// ── Cancellation service: safe by status ─────────────────────────────────────────
test('cancelPublication cancels an unclaimed job and refuses a terminal one', { skip }, async () => {
  const { cancelPublication } = await import('../lib/server/content');
  const open = await seedTarget();
  assert.equal((await cancelPublication({ workspaceId: WS, targetId: open.tid })).status, 'canceled');
  assert.equal((await status(open.tid)).status, 'canceled');
  assert.equal(await claimDue('w1'), null, 'a canceled job is not claimable');
  const done = await seedTarget();
  scenarios.set(done.tid, { kind: 'success', remoteId: 'R-DONE' });
  await runOnce('w1');
  await assert.rejects(cancelPublication({ workspaceId: WS, targetId: done.tid }), /INVALID_INPUT/, 'a published job cannot be canceled');
});

// ── Q — Kill switch: disabled engine makes no state change and no provider call ──
test('Q: a disabled engine refuses and makes no provider call', { skip }, async () => {
  const { tid } = await seedTarget();
  const c = await claimDue('w1');
  await assert.rejects(executePublication(c!.id, { ...deps('w1'), leaseToken: c!.leaseToken, enabled: false }), /PUBLISHING_DISABLED/);
  assert.equal(executeCalls, 0);
  assert.equal((await status(tid)).status, 'publishing', 'no state change from a refused engine');
});
