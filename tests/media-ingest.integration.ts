import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { ingestImageBytes } from '../lib/server/media/ingest';
import { MediaRejected } from '../lib/server/media/inspect';

// Verified ingestion (MEDIA-02/05/H) against a real disposable Postgres + a real
// local filesystem store. Per-run UUIDs so reruns against an accumulating DB
// never collide (obs 207).
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const id = { wsA: randomUUID(), wsB: randomUUID(), user: randomUUID() };
const tag = randomUUID().slice(0, 8);
let root: string;
let store: LocalStorage;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const jpeg = (seed: number) => sharp({ create: { width: 32, height: 24, channels: 3, background: { r: seed % 255, g: 2, b: 3 } } }).jpeg().toBuffer();

before(async () => {
  if (!RUN) return;
  root = await mkdtemp(join(tmpdir(), 's2s2s-ingest-'));
  const cfg: MediaConfig = { backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 8 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  store = new LocalStorage(cfg);
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'A'),($3,$4,'B')`, [id.wsA, `mi-${tag}-a`, id.wsB, `mi-${tag}-b`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x')`, [id.user, `mi-${tag}@t.example`]);
});
after(async () => { if (RUN) { await rm(root, { recursive: true, force: true }); await pool.end(); } });

test('authorized image ingest commits a verified, retrievable object', { skip }, async () => {
  const bytes = await jpeg(10);
  const r = await ingestImageBytes({ workspaceId: id.wsA, userId: id.user, bytes, declaredMime: 'application/octet-stream' }, store);
  assert.equal(r.deduped, false);
  assert.equal(r.object.content_digest, sha(bytes));
  assert.equal(r.object.mime_type, 'image/jpeg');     // verified from bytes, not the (wrong) declared mime
  assert.equal(r.object.media_kind, 'image');
  // bytes are actually in trusted storage and match the digest
  assert.deepEqual(await store.getObject(r.object.storage_key), bytes);
  assert.ok(await store.verifyObjectIntegrity(r.object.storage_key, r.object.content_digest));
  // upload finalized as committed and bound to the object
  const up = (await q(`SELECT status,object_id FROM media_uploads WHERE id=$1`, [r.uploadId])).rows[0];
  assert.equal(up.status, 'committed'); assert.equal(up.object_id, r.object.id);
});

test('identical bytes in a workspace dedup to one physical object', { skip }, async () => {
  const bytes = await jpeg(77);
  const a = await ingestImageBytes({ workspaceId: id.wsA, userId: id.user, bytes }, store);
  const b = await ingestImageBytes({ workspaceId: id.wsA, userId: id.user, bytes }, store);
  assert.equal(b.deduped, true);
  assert.equal(a.object.id, b.object.id, 'same physical object reused');
});

test('same bytes in a different workspace is a DISTINCT object (no cross-ws oracle)', { skip }, async () => {
  const bytes = await jpeg(123);
  const a = await ingestImageBytes({ workspaceId: id.wsA, userId: id.user, bytes }, store);
  const b = await ingestImageBytes({ workspaceId: id.wsB, userId: id.user, bytes }, store);
  assert.notEqual(a.object.id, b.object.id);
  assert.equal(a.object.content_digest, b.object.content_digest); // same bytes, different workspace-scoped objects
});

test('malformed media is rejected and leaves a rejected upload, no object', { skip }, async () => {
  const before = (await q(`SELECT count(*)::int n FROM media_objects WHERE workspace_id=$1`, [id.wsA])).rows[0].n;
  await assert.rejects(ingestImageBytes({ workspaceId: id.wsA, userId: id.user, bytes: Buffer.alloc(100, 0x55) }, store), MediaRejected);
  const after = (await q(`SELECT count(*)::int n FROM media_objects WHERE workspace_id=$1`, [id.wsA])).rows[0].n;
  assert.equal(after, before, 'no media_object created for rejected bytes');
  const rejected = (await q(`SELECT count(*)::int n FROM media_uploads WHERE workspace_id=$1 AND status='rejected'`, [id.wsA])).rows[0].n;
  assert.ok(rejected >= 1, 'a rejected upload row exists');
});
