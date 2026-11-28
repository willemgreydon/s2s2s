import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { ingestImageBytes, ingestVideoFile, type MediaObject } from '../lib/server/media/ingest';
import { createImageRendition, createVideoRendition } from '../lib/server/media/renditions';

const execFileP = promisify(execFile);

// Bounded media performance probe (Task Y). A small, generated workload against a
// disposable local store + the configured DB. These are LOCAL developer-machine
// numbers for sanity/bounding — NOT production SLAs (no S3 latency, no contention,
// no cold cache). Requires DATABASE_URL to a migrated disposable database.
async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t = process.hrtime.bigint();
  const value = await fn();
  return { ms: Number(process.hrtime.bigint() - t) / 1e6, value };
}
const row = (label: string, inBytes: number, outBytes: number | null, ms: number, extra = '') =>
  console.log(`  ${label.padEnd(34)} in=${(inBytes / 1024).toFixed(0).padStart(7)}KB  out=${(outBytes != null ? (outBytes / 1024).toFixed(0) : '—').padStart(7)}KB  ${ms.toFixed(1).padStart(8)}ms  ${extra}`);

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('set DATABASE_URL to a migrated disposable database');
  const root = await mkdtemp(join(tmpdir(), 's2s2s-perf-'));
  const cfg: MediaConfig = { backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 512 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  const store = new LocalStorage(cfg);
  const ws = randomUUID();
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'PERF')`, [ws, `perf-${randomUUID().slice(0, 8)}`]);
  const concurrency = Number(process.env.MEDIA_WORKER_CONCURRENCY || 1);

  console.log(`\nmedia perf probe — LOCAL numbers, NOT production SLAs`);
  console.log(`runtime: node ${process.version}, ${os.platform()}/${os.arch()}, ${os.cpus().length} cpus, sharp ${sharp.versions.sharp}, worker concurrency=${concurrency}, storage=local(tmp)\n`);

  // 1. Small-image ingestion
  const small = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 30, g: 120, b: 90 } } }).jpeg({ quality: 82 }).toBuffer();
  const smallIng = await timed(() => ingestImageBytes({ workspaceId: ws, bytes: small }, store));
  row('small-image ingestion (800×600)', small.length, Number(smallIng.value.object.byte_size), smallIng.ms);

  // 2. High-resolution image transformation (preview rendition)
  const big = await sharp({ create: { width: 6000, height: 4000, channels: 3, background: { r: 200, g: 40, b: 10 } } }).jpeg({ quality: 90 }).toBuffer();
  const bigIng = await timed(() => ingestImageBytes({ workspaceId: ws, bytes: big }, store));
  row('hi-res image ingestion (6000×4000)', big.length, Number(bigIng.value.object.byte_size), bigIng.ms);
  const rend = await timed(() => createImageRendition({ workspaceId: ws, source: bigIng.value.object, preset: 'preview' }, store));
  row('hi-res → preview rendition (webp)', Number(bigIng.value.object.byte_size), rend.value.object ? Number(rend.value.object.byte_size) : null, rend.ms);

  // 3. Concurrent equivalent rendition requests → coalesce to ONE object (dedup).
  const conc = await timed(() => Promise.all(Array.from({ length: 4 }, () => createImageRendition({ workspaceId: ws, source: bigIng.value.object, preset: 'thumbnail' }, store))));
  const uniq = new Set(conc.value.map(r => r.object?.id)).size;
  row('4× concurrent equal renditions', 0, null, conc.ms, `→ ${uniq} unique object (idempotent/coalesced)`);

  // 4+5. Short-video inspection + transcode (best-effort; needs ffmpeg).
  let videoSrc: MediaObject | null = null;
  try {
    const vpath = join(root, 'src.mp4');
    await execFileP('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=640x480:rate=24', '-pix_fmt', 'yuv420p', vpath], { timeout: 60_000 });
    const vsize = (await stat(vpath)).size;
    const vIng = await timed(() => ingestVideoFile({ workspaceId: ws, path: vpath }, store));
    videoSrc = vIng.value.object;
    row('short-video inspect+ingest (3s 480p)', vsize, Number(vIng.value.object.byte_size), vIng.ms);
    const poster = await timed(() => createVideoRendition({ workspaceId: ws, source: videoSrc!, preset: 'poster' }, store));
    row('video → poster still', Number(videoSrc.byte_size), poster.value.object ? Number(poster.value.object.byte_size) : null, poster.ms);
    const mp4 = await timed(() => createVideoRendition({ workspaceId: ws, source: videoSrc!, preset: 'mp4_720' }, store));
    row('video → mp4_720 transcode', Number(videoSrc.byte_size), mp4.value.object ? Number(mp4.value.object.byte_size) : null, mp4.ms);
  } catch (e) {
    console.log(`  video section skipped: ${e instanceof Error ? e.message.slice(0, 80) : 'ffmpeg unavailable'}`);
  }

  console.log(`\nbounding note: expensive transforms run on the SEPARATE media_processing_jobs`);
  console.log(`worker (lease-owned, concurrency=${concurrency}); they never consume publication-worker`);
  console.log(`capacity. Limits: images ≤50MP / ≤12000px, video ≤600s / ≤4096px (lib/server/media/inspect.ts).`);
  console.log(`These are local measurements only; production throughput depends on S3 latency and worker fleet size.\n`);
  await rm(root, { recursive: true, force: true });
}

main().then(() => pool.end()).catch(async e => { console.error(e instanceof Error ? e.message : e); await pool.end(); process.exit(1); });
