import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaRejected } from './inspect';

const execFileP = promisify(execFile);

// ─────────────────────────────────────────────────────────────────────────────
// Video transforms (Task J) via ffmpeg — ALWAYS invoked with an explicit argument
// array (never a shell string), a hard timeout, -nostdin, and -protocol_whitelist
// file so a hostile container cannot make ffmpeg open a network/pipe protocol.
// Input is a local path the caller materialized from a verified immutable object;
// output lands in a per-call temp dir the caller is handed and must clean up.
// Frame posters are deliberately handed back as PNG bytes so the IMAGE pipeline
// (bound/strip/webp/verify) owns the still — ffmpeg only decodes one frame.
// ─────────────────────────────────────────────────────────────────────────────

const TRANSCODE_TIMEOUT_MS = 120_000;
const FRAME_TIMEOUT_MS = 20_000;

// Media subprocesses get ONLY the environment they need (binary lookup + temp dir)
// — never the process's provider secrets or encryption keys (Task L). An explicit
// allowlist, not a redaction of process.env, so a new secret can't leak by default.
const MEDIA_ENV: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '', NODE_ENV: process.env.NODE_ENV, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) };

// Probe the ffmpeg version once (sync; avoids a top-level await — see prior obs).
let FFMPEG_IMPL = 'ffmpeg-unknown';
try {
  const out = execFileSync('ffmpeg', ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: MEDIA_ENV });
  FFMPEG_IMPL = `ffmpeg-${(out.match(/ffmpeg version (\S+)/)?.[1] ?? 'unknown')}`;
} catch { /* ffmpeg absent — callers gate on availability */ }
export { FFMPEG_IMPL };

export function ffmpegAvailable(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', env: MEDIA_ENV }); return true; } catch { return false; }
}

export type VideoPosterSpec = { v: 1; op: 'video'; preset: 'poster'; atSeconds: number };
export type VideoMp4Spec = { v: 1; op: 'video'; preset: 'mp4_720'; maxWidth: number; maxHeight: number; vcodec: 'h264'; acodec: 'aac'; crf: number; maxDurationSeconds: number; container: 'mp4' };

/** Decode a single frame at `atSeconds` to PNG bytes (the image pipeline finishes it). */
export async function extractFrame(srcPath: string, atSeconds: number): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 's2s2s-frame-'));
  const out = join(dir, 'frame.png');
  try {
    await execFileP('ffmpeg', [
      '-nostdin', '-protocol_whitelist', 'file', '-y',
      '-ss', String(Math.max(0, atSeconds)), '-i', srcPath,
      '-frames:v', '1', '-f', 'image2', '-c:v', 'png', out,
    ], { timeout: FRAME_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, env: MEDIA_ENV });
    return await readFile(out);
  } catch (e) {
    throw new MediaRejected((e as { killed?: boolean }).killed ? 'video frame extraction timed out' : 'video frame could not be extracted');
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** Bounded H.264/AAC MP4 transcode. Returns a temp dir + output path the caller
 *  ingests then removes. Resolution is scaled to fit the box (aspect preserved,
 *  even dimensions); duration is hard-capped so a mislabeled source can't run long. */
export async function transcodeMp4(srcPath: string, spec: VideoMp4Spec): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 's2s2s-transcode-'));
  const out = join(dir, 'out.mp4');
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    await execFileP('ffmpeg', [
      '-nostdin', '-protocol_whitelist', 'file', '-y',
      '-i', srcPath,
      '-t', String(spec.maxDurationSeconds),
      '-vf', `scale=w=min(${spec.maxWidth}\\,iw):h=min(${spec.maxHeight}\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(spec.crf), '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out,
    ], { timeout: TRANSCODE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, env: MEDIA_ENV });
    return { path: out, cleanup };
  } catch (e) {
    await cleanup();
    throw new MediaRejected((e as { killed?: boolean }).killed ? 'video transcode timed out' : 'video transcode failed');
  }
}
