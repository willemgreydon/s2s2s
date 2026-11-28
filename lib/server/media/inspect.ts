import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp, { type Metadata } from 'sharp';

const execFileP = promisify(execFile);
// ffprobe gets only binary-lookup + temp env — never provider secrets or keys (Task L).
const MEDIA_ENV: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '', NODE_ENV: process.env.NODE_ENV, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) };

// ─────────────────────────────────────────────────────────────────────────────
// Centralized media inspection (Task F). Media type is decided by actual BYTES,
// never by a client-declared MIME or a file extension. Images are inspected +
// bounded with sharp; video with ffprobe (invoked via execFile — no shell, fixed
// args). Potentially-active formats (SVG/HTML) are rejected outright for the
// trusted pipeline. Every limit here protects the decoder from hostile input
// (MEDIA-10/11): decompression bombs, pixel floods, unbounded frames/duration.
// ─────────────────────────────────────────────────────────────────────────────

export const IMAGE_LIMITS = {
  maxWidth: 12000,
  maxHeight: 12000,
  maxPixels: 50_000_000,   // 50 MP decoded — guards decompression bombs
  maxFrames: 300,          // animated GIF/WebP frame ceiling
};
export const VIDEO_LIMITS = {
  maxDurationSeconds: 600, // 10 min source ceiling
  maxWidth: 4096,
  maxHeight: 4096,
  probeTimeoutMs: 20_000,
};

// Source ingestion allowlist (what we accept into the library). NOT the same as
// what any provider will publish — that's verified per-provider in Phases 07-09.
export const ALLOWED = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const,
  video: ['video/mp4', 'video/quicktime'] as const,
};

export type MediaKind = 'image' | 'video';
export type Inspection = {
  kind: MediaKind;
  mimeType: string;                 // VERIFIED from bytes
  width?: number;
  height?: number;
  durationSeconds?: number;
  frames?: number;
  format?: string;
  hasAlpha?: boolean;
  codec?: { video?: string; audio?: string; container?: string; fps?: number };
};

export class MediaRejected extends Error {
  constructor(message: string) { super(message); this.name = 'MediaRejected'; }
}

// ── Magic-byte sniffing (no extension, no declared MIME) ────────────────────────
function sniff(buf: Buffer): { kind: MediaKind; mime: string } | null {
  if (buf.length < 12) return null;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  // PNG
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'image', mime: 'image/png' };
  // GIF
  if (buf.subarray(0, 6).toString('latin1') === 'GIF87a' || buf.subarray(0, 6).toString('latin1') === 'GIF89a') return { kind: 'image', mime: 'image/gif' };
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { kind: 'image', mime: 'image/webp' };
  // ISO-BMFF (MP4/MOV): bytes 4..8 == 'ftyp'
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('latin1');
    if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime' };
    return { kind: 'video', mime: 'video/mp4' };
  }
  return null;
}

/** Reject text-based / potentially-active content (SVG, HTML, XML) outright. */
function looksActive(buf: Buffer): boolean {
  const head = buf.subarray(0, 256).toString('latin1').replace(/^﻿/, '').trimStart().toLowerCase();
  return head.startsWith('<') && (head.includes('<svg') || head.includes('<!doctype html') || head.includes('<html') || head.includes('<?xml'));
}

export async function inspectImage(buf: Buffer): Promise<Inspection> {
  let meta: Metadata;
  try {
    meta = await sharp(buf, { limitInputPixels: IMAGE_LIMITS.maxPixels, animated: true }).metadata();
  } catch {
    throw new MediaRejected('image could not be decoded');
  }
  const mime = meta.format ? `image/${meta.format === 'heif' ? 'heic' : meta.format}` : '';
  if (!(ALLOWED.image as readonly string[]).includes(mime)) throw new MediaRejected(`unsupported image format: ${meta.format ?? 'unknown'}`);
  const width = meta.width ?? 0, height = meta.height ?? 0;
  if (!width || !height) throw new MediaRejected('image has no decodable dimensions');
  if (width > IMAGE_LIMITS.maxWidth || height > IMAGE_LIMITS.maxHeight) throw new MediaRejected(`image exceeds ${IMAGE_LIMITS.maxWidth}x${IMAGE_LIMITS.maxHeight}`);
  if (width * height > IMAGE_LIMITS.maxPixels) throw new MediaRejected(`image exceeds ${IMAGE_LIMITS.maxPixels} pixels`);
  const frames = meta.pages ?? 1;
  if (frames > IMAGE_LIMITS.maxFrames) throw new MediaRejected(`animated image exceeds ${IMAGE_LIMITS.maxFrames} frames`);
  return { kind: 'image', mimeType: mime, width, height, frames, format: meta.format, hasAlpha: meta.hasAlpha };
}

type FfprobeStream = { codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string };
type FfprobeOut = { format?: { duration?: string; format_name?: string; tags?: { major_brand?: string } }; streams?: FfprobeStream[] };

/** Inspect a video FILE (path) with ffprobe. Bytes are NOT loaded into memory. */
export async function inspectVideoFile(path: string): Promise<Inspection> {
  let out: string;
  try {
    const r = await execFileP('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-i', path,
    ], { timeout: VIDEO_LIMITS.probeTimeoutMs, maxBuffer: 2 * 1024 * 1024, env: MEDIA_ENV });
    out = r.stdout;
  } catch (e) {
    const msg = (e as { killed?: boolean }).killed ? 'video probe timed out' : 'video could not be probed';
    throw new MediaRejected(msg);
  }
  let data: FfprobeOut;
  try { data = JSON.parse(out); } catch { throw new MediaRejected('video probe returned no parseable metadata'); }
  const v = data.streams?.find(s => s.codec_type === 'video');
  const a = data.streams?.find(s => s.codec_type === 'audio');
  if (!v) throw new MediaRejected('no video stream found');
  const duration = Number(data.format?.duration ?? NaN);
  if (!Number.isFinite(duration) || duration <= 0) throw new MediaRejected('video has no valid duration');
  if (duration > VIDEO_LIMITS.maxDurationSeconds) throw new MediaRejected(`video exceeds ${VIDEO_LIMITS.maxDurationSeconds}s`);
  const width = v.width ?? 0, height = v.height ?? 0;
  if (width > VIDEO_LIMITS.maxWidth || height > VIDEO_LIMITS.maxHeight) throw new MediaRejected(`video exceeds ${VIDEO_LIMITS.maxWidth}x${VIDEO_LIMITS.maxHeight}`);
  const container = data.format?.format_name ?? '';
  // ISO-BMFF demuxers share one format_name ('mov,mp4,m4a,3gp,3g2,mj2'), so it
  // can't distinguish MP4 from MOV. major_brand is the authoritative signal
  // ('qt  ' => QuickTime, anything else ISO => MP4); fall back to name only if absent.
  const brand = (data.format?.tags?.major_brand ?? '').toLowerCase();
  const mime = brand.startsWith('qt') ? 'video/quicktime'
    : brand ? 'video/mp4'
    : (container.includes('qt') ? 'video/quicktime' : 'video/mp4');
  const [fn, fd] = (v.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    kind: 'video', mimeType: mime, width, height, durationSeconds: Math.round(duration * 1000) / 1000, format: container,
    codec: { video: v.codec_name, audio: a?.codec_name, container, fps: fd ? Math.round((fn / fd) * 100) / 100 : undefined },
  };
}

/** Entry point for in-memory buffers (images). Routes by SNIFFED bytes. */
export async function inspectBuffer(buf: Buffer): Promise<Inspection> {
  if (looksActive(buf)) throw new MediaRejected('active content (SVG/HTML/XML) is not accepted');
  const s = sniff(buf);
  if (!s) throw new MediaRejected('unrecognized media type');
  if (s.kind === 'image') return inspectImage(buf);
  // Video bytes should be written to a bounded temp file and inspected by path.
  throw new MediaRejected('video must be inspected from a file path (use inspectVideoFile)');
}

/** True if a buffer sniffs as a video container (caller then spools to a temp file). */
export function sniffKind(buf: Buffer): { kind: MediaKind; mime: string } | null {
  if (looksActive(buf)) return null;
  return sniff(buf);
}
