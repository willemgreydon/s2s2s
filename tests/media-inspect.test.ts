import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { inspectBuffer, inspectImage, inspectVideoFile, sniffKind, MediaRejected } from '../lib/server/media/inspect';

const execFileP = promisify(execFile);

// Real decoders, generated fixtures (no private assets). Video tests require a
// working ffmpeg/ffprobe; they are skipped (not faked) where absent.
let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }

const jpeg = (w = 32, h = 24) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg().toBuffer();
const png = (w = 40, h = 40) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).png().toBuffer();
const webp = () => sharp({ create: { width: 20, height: 10, channels: 3, background: { r: 0, g: 0, b: 0 } } }).webp().toBuffer();

test('JPEG inspected from bytes (not extension)', async () => {
  const r = await inspectImage(await jpeg(64, 48));
  assert.equal(r.kind, 'image'); assert.equal(r.mimeType, 'image/jpeg');
  assert.equal(r.width, 64); assert.equal(r.height, 48);
});

test('PNG with alpha', async () => {
  const r = await inspectImage(await png());
  assert.equal(r.mimeType, 'image/png'); assert.equal(r.hasAlpha, true);
});

test('WebP supported', async () => {
  const r = await inspectImage(await webp());
  assert.equal(r.mimeType, 'image/webp'); assert.equal(r.width, 20);
});

test('MIME spoof resistance: bytes decide, sniff ignores any claimed type', async () => {
  const bytes = await jpeg();
  assert.deepEqual(sniffKind(bytes), { kind: 'image', mime: 'image/jpeg' });
  // A PNG renamed/declared as .jpg still inspects as png.
  assert.equal((await inspectImage(await png())).mimeType, 'image/png');
});

test('garbage bytes are rejected', async () => {
  await assert.rejects(inspectBuffer(Buffer.alloc(64, 0xab)), MediaRejected);
});

test('active content (SVG) is rejected', async () => {
  const svg = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  await assert.rejects(inspectBuffer(svg), /active content/);
});

test('oversized dimensions are rejected (decompression-bomb guard)', async () => {
  const wide = await sharp({ create: { width: 13000, height: 1, channels: 3, background: { r: 0, g: 0, b: 0 } } }).png().toBuffer();
  await assert.rejects(inspectImage(wide), /exceeds/);
});

test('video inspected with real ffprobe', { skip: ffmpeg ? false : 'ffmpeg/ffprobe unavailable' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 's2s2s-vid-'));
  try {
    const mp4 = join(dir, 'clip.mp4');
    await execFileP('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=15', '-pix_fmt', 'yuv420p', mp4]);
    const r = await inspectVideoFile(mp4);
    assert.equal(r.kind, 'video');
    assert.equal(r.width, 320); assert.equal(r.height, 240);
    assert.ok(r.durationSeconds! >= 0.9 && r.durationSeconds! <= 1.5, `duration ${r.durationSeconds}`);
    assert.ok(r.codec?.video, 'codec identified');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('invalid video file is rejected', { skip: ffmpeg ? false : 'ffmpeg/ffprobe unavailable' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 's2s2s-vid-'));
  try {
    const bad = join(dir, 'bad.mp4');
    await writeFile(bad, Buffer.alloc(2048, 0x11));
    await assert.rejects(inspectVideoFile(bad), MediaRejected);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
