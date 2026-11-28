import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { ingestImageBytes } from '../lib/server/media/ingest';
import { createImageRendition } from '../lib/server/media/renditions';
import { collectOrphans, sweepTombstoned } from '../lib/server/media/gc';

// Reference-safe media GC (Task R) against real Postgres + local store. Per-run
// UUIDs (obs 207). Grace 0 so the two stages act immediately in-test.
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';
const id = { ws: randomUUID(), user: randomUUID() };
const tag = randomUUID().slice(0, 8);
let root: string, store: LocalStorage;
const ingest = (seed: number) => sharp({ create: { width: 64, height: 64, channels: 3, background: { r: seed % 255, g: 9, b: 9 } } }).jpeg().toBuffer()
  .then(b => ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: b }, store).then(r => r.object));
const exists = (oid: string) => q<{ status: string }>(`SELECT status FROM media_objects WHERE id=$1`, [oid]).then(r => r.rows[0]);

before(async () => {
  if (!RUN) return;
  root = await mkdtemp(join(tmpdir(), 's2s2s-gc-'));
  const cfg: MediaConfig = { backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 8 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  store = new LocalStorage(cfg);
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'GC')`, [id.ws, `gc-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x')`, [id.user, `gc-${tag}@t.example`]);
});
after(async () => { if (RUN) { await rm(root, { recursive: true, force: true }); await q(`DELETE FROM workspaces WHERE id=$1`, [id.ws]); await pool.end(); } });

test('an unreferenced orphan is tombstoned then physically swept', { skip }, async () => {
  const orphan = await ingest(1); // ingestion created an object + upload, but no asset references it
  const collected = await collectOrphans(0);
  assert.ok(collected >= 1, 'at least the orphan was tombstoned');
  assert.equal((await exists(orphan.id)).status, 'tombstoned');
  await sweepTombstoned(0, 100, store);
  assert.equal(await exists(orphan.id), undefined, 'row removed');
  assert.equal(await store.verifyObjectIntegrity(orphan.storage_key, orphan.content_digest), false, 'bytes gone');
});

test('an asset-referenced object is spared', { skip }, async () => {
  const obj = await ingest(2);
  const cid = randomUUID();
  await q(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status) VALUES($1,$2,'T','c',ARRAY['x'],'draft')`, [cid, id.ws]);
  await q(`INSERT INTO assets(id,content_id,workspace_id,name,mime_type,storage_path,bytes,content_digest,object_id)
           VALUES($1,$2,$3,'a.jpg','image/jpeg',$4,10,$5,$6)`, [randomUUID(), cid, id.ws, `object://${obj.id}`, obj.content_digest, obj.id]);
  await collectOrphans(0);
  assert.equal((await exists(obj.id)).status, 'committed', 'a referenced object is never tombstoned');
});

test('a rendition source + result are both spared', { skip }, async () => {
  const src = await ingest(3);
  const r = await createImageRendition({ workspaceId: id.ws, source: src, preset: 'thumbnail' }, store);
  await collectOrphans(0);
  assert.equal((await exists(src.id)).status, 'committed', 'source spared (rendition.source_object_id)');
  assert.equal((await exists(r.object!.id)).status, 'committed', 'result spared (rendition.result_object_id)');
});

test('an object with an active delivery authorization is spared', { skip }, async () => {
  const obj = await ingest(4);
  await q(`INSERT INTO media_delivery_authorizations(id,workspace_id,object_id,operation,expires_at) VALUES($1,$2,$3,'preview',now()+interval '1 hour')`, [randomUUID(), id.ws, obj.id]);
  await collectOrphans(0);
  assert.equal((await exists(obj.id)).status, 'committed', 'an active grant protects the object');
});
