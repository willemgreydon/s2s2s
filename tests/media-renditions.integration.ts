import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { ingestImageBytes } from '../lib/server/media/ingest';
import { createImageRendition } from '../lib/server/media/renditions';
import { MediaRejected } from '../lib/server/media/inspect';

// Idempotent rendition identity + real image processing (MEDIA-06/K) against a
// real disposable Postgres + local store. Per-run UUIDs so reruns against an
// accumulating DB never collide (obs 207).
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const id = { ws: randomUUID(), user: randomUUID() };
const tag = randomUUID().slice(0, 8);
let root: string;
let store: LocalStorage;
const img = (w: number, h: number, seed: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: seed % 255, g: 40, b: 80 } } }).jpeg().toBuffer();

before(async () => {
  if (!RUN) return;
  root = await mkdtemp(join(tmpdir(), 's2s2s-rend-'));
  const cfg: MediaConfig = { backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 8 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  store = new LocalStorage(cfg);
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'R')`, [id.ws, `rend-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x')`, [id.user, `rend-${tag}@t.example`]);
});
after(async () => { if (RUN) { await rm(root, { recursive: true, force: true }); await pool.end(); } });

test('thumbnail rendition produces a verified, integrity-checked result object', { skip }, async () => {
  const { object: source } = await ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: await img(2000, 1500, 11) }, store);
  const r = await createImageRendition({ workspaceId: id.ws, source, preset: 'thumbnail', userId: id.user }, store);
  assert.ok(r.object, 'result object exists');
  assert.equal(r.rendition.result_object_id, r.object!.id);
  assert.equal(r.object!.media_kind, 'image');
  assert.equal(r.object!.mime_type, 'image/webp');
  assert.ok(r.object!.width! <= 320 && r.object!.height! <= 320);
  // the stored rendition bytes match the digest the pipeline committed (MEDIA-05)
  assert.ok(await store.verifyObjectIntegrity(r.object!.storage_key, r.object!.content_digest));
  assert.notEqual(r.object!.id, source.id, 'result is a distinct object from its source');
});

test('idempotent: an equivalent request reuses the same rendition and result object', { skip }, async () => {
  const { object: source } = await ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: await img(1200, 900, 22) }, store);
  const a = await createImageRendition({ workspaceId: id.ws, source, preset: 'preview' }, store);
  const b = await createImageRendition({ workspaceId: id.ws, source, preset: 'preview' }, store);
  assert.equal(a.rendition.id, b.rendition.id, 'same rendition row');
  assert.equal(a.object!.id, b.object!.id, 'same result object');
  assert.equal(b.deduped, true);
  const n = (await q(`SELECT count(*)::int c FROM media_renditions WHERE workspace_id=$1 AND source_object_id=$2 AND preset='preview'`, [id.ws, source.id])).rows[0].c;
  assert.equal(n, 1, 'exactly one rendition row for the equivalent requests');
});

test('different presets are distinct renditions of one source', { skip }, async () => {
  const { object: source } = await ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: await img(800, 800, 33) }, store);
  const t = await createImageRendition({ workspaceId: id.ws, source, preset: 'thumbnail' }, store);
  const p = await createImageRendition({ workspaceId: id.ws, source, preset: 'preview' }, store);
  assert.notEqual(t.rendition.id, p.rendition.id);
  assert.notEqual(t.rendition.spec_digest, p.rendition.spec_digest);
});

test('a video source cannot be image-processed', { skip }, async () => {
  const fakeVideo = { ...(await ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: await img(64, 64, 44) }, store)).object, media_kind: 'video' };
  await assert.rejects(createImageRendition({ workspaceId: id.ws, source: fakeVideo, preset: 'thumbnail' }, store), MediaRejected);
});

test('a source whose stored bytes no longer match its digest is refused (MEDIA-04)', { skip }, async () => {
  const { object: source } = await ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: await img(500, 500, 55) }, store);
  // Tamper with the stored bytes behind the pinned digest.
  await writeFile(join(root, source.storage_key), Buffer.from('corrupted'));
  await assert.rejects(createImageRendition({ workspaceId: id.ws, source, preset: 'thumbnail' }, store), MediaRejected);
});
