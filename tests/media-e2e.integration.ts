import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { importFolders } from '../lib/server/importer';
import { approveCurrentRevision, scheduleApprovedPublication } from '../lib/server/content';
import { executePublication, type ProviderAdapter, type Deps } from '../lib/server/publisher';
import { _resetMediaConfig } from '../lib/server/storage/config';
import { _resetStorage } from '../lib/server/storage/index';
import { encrypt } from '../lib/server/security';

// ─────────────────────────────────────────────────────────────────────────────
// MANDATORY end-to-end media integrity regression (Stage B acceptance). Exercises
// the ACTUAL application boundaries — the real folder importer (canonical
// ingestion), the real content domain (revision/variant/approval/schedule), and
// the real publisher preflight — against a real Postgres + real local storage.
// Proves: canonical immutable objects are authoritative; the bytes dispatched are
// exactly the approved bytes even after the source is replaced; corruption/loss of
// the canonical object blocks with no provider call; and there is NO unsafe
// fallback to assets.storage_path. Uses a fake transport only — zero provider I/O.
// ─────────────────────────────────────────────────────────────────────────────

const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';
const tag = randomUUID().slice(0, 8);
const slug = `e2e-${tag}`;
const id = { ws: randomUUID(), user: randomUUID(), acct: randomUUID() };
let workDir: string, storeRoot: string, cwd0: string;

const jpeg = (seed: number) => sharp({ create: { width: 256, height: 256, channels: 3, background: { r: seed % 255, g: (seed * 7) % 255, b: (seed * 13) % 255 } } }).jpeg().toBuffer();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Write a post folder under the (cwd-relative) importer inbox. */
async function writePost(folder: string, bytes: Buffer) {
  const dir = join(workDir, 'content/inbox', slug, folder);
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'post.json'), JSON.stringify({ title: `T ${folder}` }));
  await writeFile(join(dir, 'caption.md'), `hello ${folder}`);
  await writeFile(join(dir, 'assets', 'a.jpg'), bytes);
}
const contentByRef = (folder: string) => q<{ id: string; current_revision_id: string }>(
  `SELECT id,current_revision_id FROM content WHERE workspace_id=$1 AND external_ref=$2`, [id.ws, `${slug}/${folder}`]).then(r => r.rows[0]);
const objectForRevision = (revisionId: string) => q<{ id: string; storage_key: string; content_digest: string; status: string }>(
  `SELECT o.id,o.storage_key,o.content_digest,o.status FROM revision_assets ra JOIN assets a ON a.id=ra.asset_id
     JOIN media_objects o ON o.id=a.object_id WHERE ra.revision_id=$1 LIMIT 1`, [revisionId]).then(r => r.rows[0]);

// Fake transport: records the EXACT bytes handed to dispatch (from the materialized
// localPath) and a send counter, so a test can assert which bytes were sent and
// that nothing was dispatched when preflight should block.
let sent: { calls: number; lastHash: string | null };
const fakeFacebook: ProviderAdapter = {
  name: 'facebook', supportsReconcile: false,
  async execute({ assets }) {
    sent.calls++;
    const { readFile } = await import('node:fs/promises');
    sent.lastHash = assets[0] ? sha(await readFile(assets[0].localPath)) : null;
    return { remoteId: `fake-${randomUUID().slice(0, 6)}` };
  },
};
const deps = (): Deps => ({ workerId: `w-${tag}`, leaseToken: '', enabled: true, adapters: { facebook: fakeFacebook }, leaseMs: 120_000 });

/** Approve the content's current revision + schedule a facebook target, then
 *  backdate it so preflight treats it as due. Returns the target id. */
async function scheduleDue(contentId: string): Promise<string> {
  await approveCurrentRevision({ workspaceId: id.ws, contentId, actorId: id.user });
  const { ids } = await scheduleApprovedPublication({
    workspaceId: id.ws, contentId, accountIds: [id.acct], scheduledAt: new Date(Date.now() + 3600_000).toISOString(),
    idempotencyKey: `${contentId}-${randomUUID().slice(0, 6)}`, actorId: id.user, mediaAccessible: true,
  });
  await q(`UPDATE publication_targets SET scheduled_at=now()-interval '1 minute' WHERE id=$1`, [ids[0]]);
  return ids[0];
}
/** Claim exactly this target under a fresh fenced lease (deterministic; avoids the
 *  global claim queue), then run the real publisher preflight + dispatch. */
async function runTarget(tid: string): Promise<{ status: string; failure_code: string | null }> {
  const lease = (await q<{ lease_token: string }>(
    `UPDATE publication_targets SET status='publishing',lease_owner=$2,lease_token=gen_random_uuid(),
       lease_expires_at=now()+interval '2 minutes',heartbeat_at=now(),attempt_count=attempt_count+1,stage='preflight'
     WHERE id=$1 RETURNING lease_token`, [tid, `w-${tag}`])).rows[0];
  await executePublication(tid, { ...deps(), leaseToken: lease.lease_token });
  return (await q<{ status: string; failure_code: string | null }>(`SELECT status,failure_code FROM publication_targets WHERE id=$1`, [tid])).rows[0];
}

before(async () => {
  if (!RUN) return;
  cwd0 = process.cwd();
  workDir = await mkdtemp(join(tmpdir(), 's2s2s-e2e-'));
  storeRoot = join(workDir, 'media-store');
  process.chdir(workDir);
  process.env.MEDIA_STORAGE_BACKEND = 'local';
  process.env.MEDIA_LOCAL_ROOT = storeRoot;
  _resetMediaConfig(); _resetStorage();
  await q(`INSERT INTO workspaces(id,slug,name) VALUES($1,$2,'E2E')`, [id.ws, slug]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'x')`, [id.user, `${slug}@t.example`]);
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,status)
           VALUES($1,$2,'facebook',$3,'FB',$4,'connected')`, [id.acct, id.ws, `pa-${tag}`, encrypt('fake-token')]);
});
after(async () => {
  if (!RUN) return;
  process.chdir(cwd0);
  await q(`DELETE FROM workspaces WHERE id=$1`, [id.ws]);
  await rm(workDir, { recursive: true, force: true });
  await pool.end();
});

test('tamper flow: approved bytes A are dispatched even after the source is replaced with B', { skip }, async () => {
  sent = { calls: 0, lastHash: null };
  const A = await jpeg(1), B = await jpeg(200);
  assert.notEqual(sha(A), sha(B));

  // 1-3: import A → verified immutable object + revision
  await writePost('postA', A);
  const imp = (await importFolders()).find(r => r.workspace === slug && r.folder === 'postA');
  assert.equal(imp?.outcome, 'imported_draft');
  const c1 = await contentByRef('postA');
  const rev1 = c1.current_revision_id;
  const objA = await objectForRevision(rev1);
  assert.ok(objA, 'a committed media object exists for the import');
  assert.equal(objA.content_digest, sha(A), 'object is content-addressed to exactly A');
  assert.equal(objA.status, 'committed');

  // 4-7: variant + approval + scheduled publication, bound to revision 1
  const tid = await scheduleDue(c1.id);
  const approvedRev = (await q<{ revision_id: string }>(`SELECT revision_id FROM publication_targets WHERE id=$1`, [tid])).rows[0].revision_id;
  assert.equal(approvedRev, rev1);

  // 8-10: replace the source with B and re-import → new object + new revision
  await writePost('postA', B);
  const imp2 = (await importFolders()).find(r => r.workspace === slug && r.folder === 'postA');
  assert.equal(imp2?.outcome, 'revised_draft');
  const c2 = await contentByRef('postA');
  const rev2 = c2.current_revision_id;
  assert.notEqual(rev2, rev1, 'a changed re-import creates a new immutable revision');
  const objB = await objectForRevision(rev2);
  assert.equal(objB.content_digest, sha(B), 'the new revision points at a new object addressed to B');

  // 11: the original approval does NOT silently authorize the new revision
  const covers = (await q(`SELECT 1 FROM approval_decisions WHERE workspace_id=$1 AND revision_id=$2 AND decision='APPROVED' AND revoked_at IS NULL`, [id.ws, rev2])).rowCount;
  assert.equal(covers, 0, 'no approval binds the new revision B');
  const contentStatus = (await q<{ status: string }>(`SELECT status FROM content WHERE id=$1`, [c1.id])).rows[0].status;
  assert.equal(contentStatus, 'draft', 'the changed content fell back to draft');

  // 12-13: resolve the previously scheduled publication → it still dispatches A
  const res = await runTarget(tid);
  assert.equal(res.status, 'published');
  assert.equal(sent.calls, 1, 'exactly one dispatch');
  assert.equal(sent.lastHash, sha(A), 'dispatched the ORIGINAL approved bytes A');
  assert.notEqual(sent.lastHash, sha(B), 'never dispatched the replaced bytes B');
});

test('14-16: corruption of the committed object blocks execution with no provider call', { skip }, async () => {
  sent = { calls: 0, lastHash: null };
  const C = await jpeg(42);
  await writePost('postC', C);
  await importFolders();
  const c = await contentByRef('postC');
  const obj = await objectForRevision(c.current_revision_id);
  const tid = await scheduleDue(c.id);
  // Corrupt the stored bytes of the committed object.
  await writeFile(join(storeRoot, obj.storage_key), Buffer.from('not the approved image'));
  const res = await runTarget(tid);
  assert.equal(res.failure_code, 'ASSET_INTEGRITY_FAILED');
  assert.notEqual(res.status, 'published');
  assert.equal(sent.calls, 0, 'no provider request was sent');
});

test('missing canonical object (tombstoned) blocks — no fallback to storage_path', { skip }, async () => {
  sent = { calls: 0, lastHash: null };
  await writePost('postD', await jpeg(77));
  await importFolders();
  const c = await contentByRef('postD');
  const obj = await objectForRevision(c.current_revision_id);
  const tid = await scheduleDue(c.id);
  await q(`UPDATE media_objects SET status='tombstoned',tombstoned_at=now() WHERE id=$1`, [obj.id]);
  const res = await runTarget(tid);
  assert.equal(res.failure_code, 'ASSET_INTEGRITY_FAILED');
  assert.equal(sent.calls, 0, 'blocked, never fell back to the mutable legacy path');
});

// NB: "missing pinned digest refusal" is covered by publishing.integration "L",
// which exercises the SAME shared verifyAndMaterialize null/invalid-digest branch
// (it runs before the object/legacy split). revision_assets is append-only here, so
// we do not re-forge it; the FK case below completes the e2e refusal matrix.

test('a foreign-workspace object cannot even be referenced (composite FK)', { skip }, async () => {
  // Create an object in a second workspace, then attempt to point a workspace-1
  // asset at it: the (workspace_id, object_id) composite FK must reject the row.
  const ws2 = randomUUID();
  await q(`INSERT INTO workspaces(id,slug,name) VALUES($1,$2,'E2E2')`, [ws2, `e2e2-${tag}`]);
  const foreignObj = randomUUID();
  await q(`INSERT INTO media_objects(id,workspace_id,storage_backend,storage_key,content_digest,byte_size,mime_type,media_kind)
           VALUES($1,$2,'local',$3,$4,10,'image/jpeg','image')`, [foreignObj, ws2, `k-${tag}`, 'a'.repeat(64)]);
  const c = await contentByRef('postA');
  await assert.rejects(
    q(`UPDATE assets SET object_id=$2 WHERE content_id=$1`, [c.id, foreignObj]),
    /foreign key|assets_ws_object_fk/i,
    'a cross-workspace object reference is impossible',
  );
  await q(`DELETE FROM workspaces WHERE id=$1`, [ws2]);
});
