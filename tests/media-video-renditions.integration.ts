import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pool, q } from '../lib/server/db';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { ingestVideoFile, ingestImageBytes } from '../lib/server/media/ingest';
import { createVideoRendition } from '../lib/server/media/renditions';
import { MediaRejected } from '../lib/server/media/inspect';
import sharp from 'sharp';

const execFileP = promisify(execFile);

// Real ffmpeg transcodes/frame-extraction on a generated clip (no private assets),
// against a real disposable Postgres + local store. Skipped (not faked) where
// ffmpeg is absent (obs 198: probe, don't assume). Per-run UUIDs (obs 207).
let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }
const skip = !process.env.DATABASE_URL ? 'set DATABASE_URL to a migrated disposable database to run'
  : !ffmpeg ? 'ffmpeg not available' : false;

const id = { ws: randomUUID(), user: randomUUID() };
const tag = randomUUID().slice(0, 8);
let root: string, clipDir: string, clip: string;
let store: LocalStorage;

before(async () => {
  if (skip) return;
  root = await mkdtemp(join(tmpdir(), 's2s2s-vrend-'));
  clipDir = await mkdtemp(join(tmpdir(), 's2s2s-vclip-'));
  clip = join(clipDir, 'src.mp4');
  await execFileP('ffmpeg', ['-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=640x480:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  const cfg: MediaConfig = { backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 32 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  store = new LocalStorage(cfg);
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'V')`, [id.ws, `vrend-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x')`, [id.user, `vrend-${tag}@t.example`]);
});
after(async () => { if (!skip) { await rm(root, { recursive: true, force: true }); await rm(clipDir, { recursive: true, force: true }); await pool.end(); } });

test('poster rendition extracts a frame and finishes it as a verified image object', { skip }, async () => {
  const { object: source } = await ingestVideoFile({ workspaceId: id.ws, userId: id.user, path: clip }, store);
  assert.equal(source.media_kind, 'video');
  const r = await createVideoRendition({ workspaceId: id.ws, source, preset: 'poster', userId: id.user }, store);
  assert.ok(r.object, 'poster object exists');
  assert.equal(r.object!.media_kind, 'image');
  assert.equal(r.object!.mime_type, 'image/webp');
  assert.ok(await store.verifyObjectIntegrity(r.object!.storage_key, r.object!.content_digest));
  assert.equal((await sharp(await store.getObject(r.object!.storage_key)).metadata()).format, 'webp');
});

test('mp4_720 transcode produces a verified H.264 MP4 within the bound', { skip }, async () => {
  const { object: source } = await ingestVideoFile({ workspaceId: id.ws, userId: id.user, path: clip }, store);
  const r = await createVideoRendition({ workspaceId: id.ws, source, preset: 'mp4_720', userId: id.user }, store);
  assert.ok(r.object, 'transcode object exists');
  assert.equal(r.object!.media_kind, 'video');
  assert.equal(r.object!.mime_type, 'video/mp4');
  assert.ok(Number(r.object!.duration_seconds) > 0, 'has a real duration');
  assert.ok((r.object!.height ?? 9999) <= 720, 'within 720 box');
  assert.ok(await store.verifyObjectIntegrity(r.object!.storage_key, r.object!.content_digest));
  const insp = (await q<{ inspection: { codec?: { video?: string } } }>(`SELECT inspection FROM media_objects WHERE id=$1`, [r.object!.id])).rows[0].inspection;
  assert.equal(insp.codec?.video, 'h264', 'transcoded to H.264');
});

test('idempotent: a second mp4_720 request reuses the transcode (no re-encode)', { skip }, async () => {
  const { object: source } = await ingestVideoFile({ workspaceId: id.ws, userId: id.user, path: clip }, store);
  const a = await createVideoRendition({ workspaceId: id.ws, source, preset: 'mp4_720' }, store);
  const b = await createVideoRendition({ workspaceId: id.ws, source, preset: 'mp4_720' }, store);
  assert.equal(a.rendition.id, b.rendition.id);
  assert.equal(a.object!.id, b.object!.id);
  assert.equal(b.deduped, true);
});

test('an image source cannot be video-processed', { skip }, async () => {
  const { object: image } = await ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: await sharp({ create: { width: 10, height: 10, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer() }, store);
  await assert.rejects(createVideoRendition({ workspaceId: id.ws, source: image, preset: 'poster' }, store), MediaRejected);
});
