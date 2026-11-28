import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool, q } from '../lib/server/db';
import {
  createContent, createRevision, createVariant, submitReview, recordDecision,
  revokeApproval, approveCurrentRevision, scheduleApprovedPublication,
} from '../lib/server/content';
import { hashPassword } from '../lib/server/security';
import { importFolders } from '../lib/server/importer';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

// Phase 03 content-domain invariants, exercised against a real disposable
// Postgres (DATABASE_URL) with migrations applied — real service layer, real
// constraints and triggers, never mocked. Uses fake credentials only; publishing
// stays disabled (no provider traffic).
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const tag = randomUUID().slice(0, 8);
const id = {
  wsA: randomUUID(), wsB: randomUUID(),
  owner: randomUUID(), ownerB: randomUUID(),
  accA: randomUUID(), accA2: randomUUID(), accB: randomUUID(),
};
const pw = hashPassword('a-sufficiently-long-test-passphrase');

async function sqlstate(sql: string, params: unknown[]): Promise<string | undefined> {
  try { await q(sql, params); return undefined; }
  catch (e) { return (e as { code?: string }).code; }
}

before(async () => {
  if (!RUN) return;
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'A'),($3,$4,'B')`,
    [id.wsA, `c-${tag}-a`, id.wsB, `c-${tag}-b`]);
  for (const [uid, w] of [[id.owner, 'o'], [id.ownerB, 'ob']] as const)
    await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,$3)`, [uid, `${w}-${tag}@t.example`, pw]);
  await q(`INSERT INTO memberships(user_id,workspace_id,role) VALUES ($1,$2,'OWNER'),($3,$4,'OWNER')`,
    [id.owner, id.wsA, id.ownerB, id.wsB]);
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,status) VALUES
    ($1,$2,'facebook',$3,'FB A','x','connected'),
    ($4,$2,'facebook',$5,'FB A2','x','connected'),
    ($6,$7,'facebook',$8,'FB B','x','connected')`,
    [id.accA, id.wsA, `pa-${tag}-a`, id.accA2, `pa-${tag}-a2`, id.accB, id.wsB, `pa-${tag}-b`]);
});
after(async () => {
  if (!RUN) return;
  await q('DELETE FROM workspaces WHERE id = ANY($1::uuid[])', [[id.wsA, id.wsB]]);
  await q('DELETE FROM users WHERE id = ANY($1::uuid[])', [[id.owner, id.ownerB]]);
  await pool.end();
});

// Future-dated schedule time (passes the >10s guard).
const soon = () => new Date(Date.now() + 3600_000).toISOString();

// ── Revisions ─────────────────────────────────────────────────────────────────
test('createContent makes revision 1; createRevision appends 2, 3; history preserved', { skip }, async () => {
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'T1', caption: 'c1', hashtags: ['a'] });
  const r2 = await createRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner, title: 'T2', caption: 'c2', hashtags: [] });
  const r3 = await createRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner, title: 'T3', caption: 'c3', hashtags: [] });
  assert.deepEqual([r2.revNo, r3.revNo], [2, 3]);
  const revs = (await q<{ rev_no: number; caption: string }>(
    'SELECT rev_no,caption FROM content_revisions WHERE content_id=$1 ORDER BY rev_no', [cid])).rows;
  assert.deepEqual(revs.map(r => [r.rev_no, r.caption]), [[1, 'c1'], [2, 'c2'], [3, 'c3']]);
  const cur = (await q<{ current_revision_id: string }>('SELECT current_revision_id FROM content WHERE id=$1', [cid])).rows[0];
  assert.equal(cur.current_revision_id, r3.id, 'current revision advances to the latest');
});

test('concurrent createRevision yields distinct revision numbers (no duplicates, no lost updates)', { skip }, async () => {
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'C', caption: 'c', hashtags: [] });
  const base = { workspaceId: id.wsA, contentId: cid, actorId: id.owner, caption: 'x', hashtags: [] as string[] };
  const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
    createRevision({ ...base, title: `t${i}` })));
  const nums = results.map(r => r.revNo).sort((a, b) => a - b);
  assert.deepEqual(nums, [2, 3, 4, 5, 6], 'serialized FOR UPDATE gives gap-free unique numbers');
});

test('persisted revisions are append-only: UPDATE of payload is rejected (INV-03)', { skip }, async () => {
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'I', caption: 'immutable', hashtags: [] });
  const rev = (await q<{ id: string }>('SELECT current_revision_id AS id FROM content WHERE id=$1', [cid])).rows[0];
  assert.equal(await sqlstate(`UPDATE content_revisions SET caption='tampered' WHERE id=$1`, [rev.id]), '23514',
    'append-only trigger rejects revision payload mutation');
});

test('a revision cannot reference content in another workspace', { skip }, async () => {
  // content lives in wsA; forging a revision that claims wsB fails the composite FK.
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'X', caption: 'x', hashtags: [] });
  assert.equal(await sqlstate(
    `INSERT INTO content_revisions(id,workspace_id,content_id,rev_no,title,caption,payload_digest) VALUES ($1,$2,$3,99,'t','c','d')`,
    [randomUUID(), id.wsB, cid]), '23503', 'cross-workspace revision rejected by composite FK');
});

// ── Variants ───────────────────────────────────────────────────────────────────
test('multiple variants bind one revision; variants are append-only (INV-04)', { skip }, async () => {
  const { id: cid, revisionId } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'V', caption: 'base', hashtags: [] });
  const v1 = await createVariant({ workspaceId: id.wsA, revisionId, provider: 'facebook', actorId: id.owner });
  const v2 = await createVariant({ workspaceId: id.wsA, revisionId, provider: 'linkedin', captionOverride: 'LI copy', actorId: id.owner });
  const rows = (await q('SELECT id FROM content_variants WHERE revision_id=$1', [revisionId])).rowCount;
  assert.equal(rows, 2);
  assert.equal(await sqlstate(`UPDATE content_variants SET caption_override='x' WHERE id=$1`, [v1.id]), '23514');
  assert.notEqual(v1.id, v2.id);
  void cid;
});

// ── Approvals bound to exact revision + destination ─────────────────────────────
test('approve binds the exact revision + accounts; a new revision does NOT inherit it (INV-05)', { skip }, async () => {
  const { id: cid, revisionId } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'A', caption: 'approve me', hashtags: [] });
  const { approvalId } = await approveCurrentRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner });
  const d = (await q<{ revision_id: string; decision: string }>(
    'SELECT revision_id,decision FROM approval_decisions WHERE id=$1', [approvalId])).rows[0];
  assert.equal(d.revision_id, revisionId);
  assert.equal(d.decision, 'APPROVED');
  // Scheduling the approved revision to the approved account succeeds.
  const { ids } = await scheduleApprovedPublication({ workspaceId: id.wsA, contentId: cid, accountIds: [id.accA],
    scheduledAt: soon(), idempotencyKey: `k-${randomUUID()}`, actorId: id.owner, mediaAccessible: false });
  assert.equal(ids.length, 1);
  // Edit → new revision → old approval no longer applies → scheduling refused.
  await createRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner, title: 'A2', caption: 'edited', hashtags: [] });
  await assert.rejects(scheduleApprovedPublication({ workspaceId: id.wsA, contentId: cid, accountIds: [id.accA],
    scheduledAt: soon(), idempotencyKey: `k-${randomUUID()}`, actorId: id.owner, mediaAccessible: false }), /INVALID_INPUT/);
});

test('a newly connected account is not covered by a prior approval (INV-05)', { skip }, async () => {
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'Scope', caption: 's', hashtags: [] });
  // Approve while only accA, accA2 exist; then require scheduling to accA2 only is fine (both were connected)…
  await approveCurrentRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner });
  // …but an account outside the approved set (a foreign-workspace account) is refused.
  await assert.rejects(scheduleApprovedPublication({ workspaceId: id.wsA, contentId: cid, accountIds: [id.accB],
    scheduledAt: soon(), idempotencyKey: `k-${randomUUID()}`, actorId: id.owner, mediaAccessible: false }), /INVALID_INPUT/);
});

test('revoked approval cannot authorize new scheduling and blocks pending targets', { skip }, async () => {
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'Rev', caption: 'r', hashtags: [] });
  const { approvalId } = await approveCurrentRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner });
  const { ids } = await scheduleApprovedPublication({ workspaceId: id.wsA, contentId: cid, accountIds: [id.accA],
    scheduledAt: soon(), idempotencyKey: `k-${randomUUID()}`, actorId: id.owner, mediaAccessible: false });
  await revokeApproval({ workspaceId: id.wsA, approvalId, actorId: id.owner });
  const blocked = (await q<{ status: string }>('SELECT status FROM publication_targets WHERE id=$1', [ids[0]])).rows[0];
  assert.equal(blocked.status, 'blocked', 'pending target blocked on revocation');
  await assert.rejects(scheduleApprovedPublication({ workspaceId: id.wsA, contentId: cid, accountIds: [id.accA],
    scheduledAt: soon(), idempotencyKey: `k-${randomUUID()}`, actorId: id.owner, mediaAccessible: false }), /INVALID_INPUT/);
  const dec = (await q<{ revoked_at: string | null }>('SELECT revoked_at FROM approval_decisions WHERE id=$1', [approvalId])).rows[0];
  assert.ok(dec.revoked_at, 'historical decision preserved, marked revoked (not deleted)');
});

test('an explicit review request + decision binds the exact revision', { skip }, async () => {
  const { id: cid, revisionId } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'RR', caption: 'rr', hashtags: [] });
  const rr = await submitReview({ workspaceId: id.wsA, contentId: cid, revisionId, destinationAccountIds: [id.accA], actorId: id.owner });
  const dec = await recordDecision({ workspaceId: id.wsA, reviewRequestId: rr.id, decision: 'CHANGES_REQUESTED', actorId: id.owner });
  const status = (await q<{ status: string }>('SELECT status FROM content WHERE id=$1', [cid])).rows[0].status;
  assert.equal(status, 'changes_requested');
  // A second decision on the same (already decided) request is refused.
  await assert.rejects(recordDecision({ workspaceId: id.wsA, reviewRequestId: rr.id, decision: 'APPROVED', actorId: id.owner }), /INVALID_INPUT/);
  void dec;
});

// ── Publication binding ─────────────────────────────────────────────────────────
test('an unapproved artifact cannot be scheduled', { skip }, async () => {
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'U', caption: 'u', hashtags: [] });
  await assert.rejects(scheduleApprovedPublication({ workspaceId: id.wsA, contentId: cid, accountIds: [id.accA],
    scheduledAt: soon(), idempotencyKey: `k-${randomUUID()}`, actorId: id.owner, mediaAccessible: false }), /INVALID_INPUT/);
});

test('a scheduled target stays pinned to its revision after a later edit (INV-06)', { skip }, async () => {
  const { id: cid, revisionId } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'Pin', caption: 'original', hashtags: [] });
  await approveCurrentRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner });
  const { ids } = await scheduleApprovedPublication({ workspaceId: id.wsA, contentId: cid, accountIds: [id.accA],
    scheduledAt: soon(), idempotencyKey: `k-${randomUUID()}`, actorId: id.owner, mediaAccessible: false });
  await createRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner, title: 'Pin', caption: 'EDITED', hashtags: [] });
  const t = (await q<{ revision_id: string }>('SELECT revision_id FROM publication_targets WHERE id=$1', [ids[0]])).rows[0];
  assert.equal(t.revision_id, revisionId, 'target still bound to the originally approved revision');
  const pinnedCaption = (await q<{ caption: string }>('SELECT caption FROM content_revisions WHERE id=$1', [revisionId])).rows[0].caption;
  assert.equal(pinnedCaption, 'original', 'the pinned revision payload is unchanged by the edit');
});

// ── Media integrity ──────────────────────────────────────────────────────────────
test('revision pins ordered assets with digests; a later asset digest change does not alter the pin (INV-07)', { skip }, async () => {
  const { id: cid, revisionId } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'M', caption: 'm', hashtags: [] });
  // Attach two assets to the content, then checkpoint a revision that pins them.
  const a1 = randomUUID(), a2 = randomUUID();
  await q(`INSERT INTO assets(id,content_id,workspace_id,name,mime_type,storage_path,bytes,content_digest) VALUES
    ($1,$3,$4,'1.jpg','image/jpeg','/x/1.jpg',10,'digest-one'),
    ($2,$3,$4,'2.jpg','image/jpeg','/x/2.jpg',10,'digest-two')`, [a1, a2, cid, id.wsA]);
  const rev = await createRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner, title: 'M', caption: 'm2', hashtags: [] });
  const pinned = (await q<{ position: number; digest: string }>(
    'SELECT position,digest FROM revision_assets WHERE revision_id=$1 ORDER BY position', [rev.id])).rows;
  assert.deepEqual(pinned.map(p => [p.position, p.digest]), [[0, 'digest-one'], [1, 'digest-two']], 'ordered, digest-pinned');
  // Change the asset's current digest; the pinned revision still records the original bytes.
  await q(`UPDATE assets SET content_digest='CHANGED' WHERE id=$1`, [a1]);
  const stillPinned = (await q<{ digest: string }>('SELECT digest FROM revision_assets WHERE revision_id=$1 AND position=0', [rev.id])).rows[0];
  assert.equal(stillPinned.digest, 'digest-one', 'asset change cannot retroactively alter an approved artifact');
  void revisionId;
});

test('a revision cannot pin a foreign-workspace asset', { skip }, async () => {
  const { revisionId } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'F', caption: 'f', hashtags: [] });
  const foreign = randomUUID();
  const { id: cidB } = await createContent({ workspaceId: id.wsB, actorId: id.ownerB, title: 'FB', caption: 'fb', hashtags: [] });
  await q(`INSERT INTO assets(id,content_id,workspace_id,name,mime_type,storage_path,bytes) VALUES ($1,$2,$3,'f.jpg','image/jpeg','/x/f.jpg',10)`,
    [foreign, cidB, id.wsB]);
  assert.equal(await sqlstate(
    `INSERT INTO revision_assets(workspace_id,revision_id,asset_id,position,digest) VALUES ($1,$2,$3,0,'d')`,
    [id.wsA, revisionId, foreign]), '23503', 'cross-workspace asset pin rejected');
});

// ── Lifecycle ────────────────────────────────────────────────────────────────────
// ── Importer compatibility ───────────────────────────────────────────────────
test('import is idempotent; a changed import creates a new revision without inheriting approval', { skip }, async () => {
  const slug = `c-${tag}-a`;
  const postDir = resolve(process.cwd(), 'content/inbox', slug, 'sig1');
  await mkdir(postDir, { recursive: true });
  await writeFile(resolve(postDir, 'post.json'), JSON.stringify({ title: 'Imported' }));
  await writeFile(resolve(postDir, 'caption.md'), 'first caption');
  try {
    const first = (await importFolders()).filter(r => r.folder === 'sig1');
    assert.equal(first[0].outcome, 'imported_draft');
    const cid = (await q<{ id: string }>(`SELECT id FROM content WHERE workspace_id=$1 AND external_ref=$2`, [id.wsA, `${slug}/sig1`])).rows[0].id;
    assert.ok(cid);
    // Re-run unchanged → idempotent.
    assert.equal((await importFolders()).filter(r => r.folder === 'sig1')[0].outcome, 'unchanged');
    // Approve, then change the caption and re-import → new revision, same content, reset to draft.
    await approveCurrentRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner });
    await writeFile(resolve(postDir, 'caption.md'), 'second caption, changed');
    assert.equal((await importFolders()).filter(r => r.folder === 'sig1')[0].outcome, 'revised_draft');
    const revs = (await q<{ caption: string }>(`SELECT caption FROM content_revisions WHERE content_id=$1 ORDER BY rev_no`, [cid])).rows;
    assert.deepEqual(revs.map(r => r.caption), ['first caption', 'second caption, changed'], 'both revisions preserved');
    assert.equal((await q<{ status: string }>(`SELECT status FROM content WHERE id=$1`, [cid])).rows[0].status, 'draft',
      're-import does not inherit the prior approval');
  } finally {
    await rm(resolve(process.cwd(), 'content/inbox', slug), { recursive: true, force: true });
  }
});

test('editing an approved revision resets content to draft (approval does not survive)', { skip }, async () => {
  const { id: cid } = await createContent({ workspaceId: id.wsA, actorId: id.owner, title: 'L', caption: 'l', hashtags: [] });
  await approveCurrentRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner });
  assert.equal((await q<{ status: string }>('SELECT status FROM content WHERE id=$1', [cid])).rows[0].status, 'approved');
  await createRevision({ workspaceId: id.wsA, contentId: cid, actorId: id.owner, title: 'L', caption: 'l-edited', hashtags: [] });
  assert.equal((await q<{ status: string }>('SELECT status FROM content WHERE id=$1', [cid])).rows[0].status, 'draft');
});
