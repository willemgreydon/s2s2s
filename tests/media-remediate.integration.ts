import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { remediateAssets } from '../lib/server/media/remediate';

// Legacy asset remediation (Task P) against a real disposable Postgres + local
// store. Per-run UUIDs so reruns against an accumulating DB never collide (obs 207).
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const id = { ws: randomUUID(), user: randomUUID(), content: randomUUID() };
const tag = randomUUID().slice(0, 8);
let legacyRoot: string;   // where the (safe) legacy files live
let storeRoot: string;    // the canonical object store
let store: LocalStorage;
const jpeg = (seed: number) => sharp({ create: { width: 64, height: 48, channels: 3, background: { r: seed % 255, g: 20, b: 60 } } }).jpeg().toBuffer();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Insert a legacy asset row (object_id NULL) pointing at `path`, with the given digest. */
async function legacyAsset(name: string, path: string, digest: string | null): Promise<string> {
  const aid = randomUUID();
  await q(`INSERT INTO assets(id,content_id,workspace_id,name,mime_type,storage_path,bytes,content_digest)
           VALUES($1,$2,$3,$4,'image/jpeg',$5,10,$6)`, [aid, id.content, id.ws, name, path, digest]);
  return aid;
}
const roots = () => [legacyRoot];
async function verdictOf(assetId: string, mode: 'inspect' | 'dry-run' | 'commit') {
  const { reports } = await remediateAssets({ mode, workspaceId: id.ws, allowedRoots: roots(), storage: store });
  return reports.find(r => r.assetId === assetId);
}

before(async () => {
  if (!RUN) return;
  legacyRoot = await mkdtemp(join(tmpdir(), 's2s2s-legacy-'));
  storeRoot = await mkdtemp(join(tmpdir(), 's2s2s-store-'));
  const cfg: MediaConfig = { backend: 'local', localRoot: storeRoot, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 8 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  store = new LocalStorage(cfg);
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'P')`, [id.ws, `rem-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x')`, [id.user, `rem-${tag}@t.example`]);
  await q(`INSERT INTO content(id,workspace_id,title,caption) VALUES ($1,$2,'t','c')`, [id.content, id.ws]);
});
after(async () => { if (RUN) { await rm(legacyRoot, { recursive: true, force: true }); await rm(storeRoot, { recursive: true, force: true }); await pool.end(); } });

test('valid known-digest legacy asset: dry-run reports remediable without mutating; commit binds an object', { skip }, async () => {
  const bytes = await jpeg(11);
  const p = join(legacyRoot, `ok-${tag}.jpg`);
  await writeFile(p, bytes);
  const aid = await legacyAsset('ok.jpg', p, sha(bytes));

  const dry = await verdictOf(aid, 'dry-run');
  assert.equal(dry?.verdict, 'remediable');
  assert.equal((await q(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0].object_id, null, 'dry-run made no mutation');

  const done = await verdictOf(aid, 'commit');
  assert.equal(done?.verdict, 'remediable');
  assert.equal(done?.remediated, true);
  const obj = (await q<{ object_id: string }>(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0];
  assert.ok(obj.object_id, 'asset now bound to an object');
  const o = (await q<{ content_digest: string; status: string }>(`SELECT content_digest,status FROM media_objects WHERE id=$1`, [obj.object_id])).rows[0];
  assert.equal(o.content_digest, sha(bytes), 'bound object hashes to the historical digest');
  assert.equal(o.status, 'committed');
});

test('missing-digest asset stays blocked (uncertain provenance, never auto-authorized)', { skip }, async () => {
  const bytes = await jpeg(22);
  const p = join(legacyRoot, `nodigest-${tag}.jpg`);
  await writeFile(p, bytes);
  const aid = await legacyAsset('nodigest.jpg', p, null);
  const r = await verdictOf(aid, 'commit');
  assert.equal(r?.verdict, 'missing_digest');
  assert.equal((await q(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0].object_id, null, 'not bound');
});

test('missing file is reported and never bound', { skip }, async () => {
  const bytes = await jpeg(33);
  const aid = await legacyAsset('gone.jpg', join(legacyRoot, `gone-${tag}.jpg`), sha(bytes)); // file never written
  const r = await verdictOf(aid, 'commit');
  assert.equal(r?.verdict, 'missing_file');
  assert.equal((await q(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0].object_id, null);
});

test('digest mismatch blocks: the current file is NOT retroactively authorized', { skip }, async () => {
  const real = await jpeg(44);
  const p = join(legacyRoot, `mismatch-${tag}.jpg`);
  await writeFile(p, real);
  // A historical digest that provably does not describe these bytes.
  const aid = await legacyAsset('mismatch.jpg', p, 'c'.repeat(64));
  const r = await verdictOf(aid, 'commit');
  assert.equal(r?.verdict, 'digest_mismatch');
  assert.equal((await q(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0].object_id, null);
});

test('unsafe path is rejected (sentinel, traversal, and symlink forms)', { skip }, async () => {
  const sentinel = await legacyAsset('sentinel.jpg', 'object://deadbeef', 'a'.repeat(64));
  assert.equal((await verdictOf(sentinel, 'commit'))?.verdict, 'unsafe_path');

  const outside = await legacyAsset('outside.jpg', '/etc/hosts', 'b'.repeat(64));
  assert.equal((await verdictOf(outside, 'commit'))?.verdict, 'unsafe_path');

  const bytes = await jpeg(55);
  const realTarget = join(legacyRoot, `link-target-${tag}.jpg`);
  await writeFile(realTarget, bytes);
  const linkPath = join(legacyRoot, `link-${tag}.jpg`);
  await symlink(realTarget, linkPath);
  const linked = await legacyAsset('linked.jpg', linkPath, sha(bytes));
  assert.equal((await verdictOf(linked, 'commit'))?.verdict, 'unsafe_path', 'symlink inside the root is still refused');
});

test('repeated remediation is safe: a second commit does not rebind or duplicate', { skip }, async () => {
  const bytes = await jpeg(66);
  const p = join(legacyRoot, `idem-${tag}.jpg`);
  await writeFile(p, bytes);
  const aid = await legacyAsset('idem.jpg', p, sha(bytes));
  const first = await verdictOf(aid, 'commit');
  assert.equal(first?.remediated, true);
  const boundTo = (await q<{ object_id: string }>(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0].object_id;

  // Second pass: the asset is no longer in the legacy (object_id NULL) set at all.
  const second = await remediateAssets({ mode: 'commit', workspaceId: id.ws, allowedRoots: roots(), storage: store });
  assert.equal(second.reports.find(r => r.assetId === aid), undefined, 'already-bound asset is not re-processed');
  assert.equal((await q<{ object_id: string }>(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0].object_id, boundTo, 'binding unchanged');
});

test('remediation binds an object but fabricates NO approval evidence', { skip }, async () => {
  const bytes = await jpeg(77);
  const p = join(legacyRoot, `approval-${tag}.jpg`);
  await writeFile(p, bytes);
  const aid = await legacyAsset('approval.jpg', p, sha(bytes));
  const before = (await q<{ c: number }>(`SELECT count(*)::int c FROM approval_decisions WHERE workspace_id=$1`, [id.ws])).rows[0].c;
  await verdictOf(aid, 'commit');
  const after = (await q<{ c: number }>(`SELECT count(*)::int c FROM approval_decisions WHERE workspace_id=$1`, [id.ws])).rows[0].c;
  assert.equal(after, before, 'no approval decision created by remediation');
});

test('inspect mode never mutates, even for a clearly remediable asset', { skip }, async () => {
  const bytes = await jpeg(88);
  const p = join(legacyRoot, `inspect-${tag}.jpg`);
  await writeFile(p, bytes);
  const aid = await legacyAsset('inspect.jpg', p, sha(bytes));
  const r = await verdictOf(aid, 'inspect');
  assert.equal(r?.verdict, 'remediable');
  assert.equal((await q(`SELECT object_id FROM assets WHERE id=$1`, [aid])).rows[0].object_id, null, 'inspect is read-only');
});
