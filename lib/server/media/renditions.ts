import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';
import { q, logEvent } from '../db';
import { getStorage, type StorageAdapter } from '../storage/index';
import { IMAGE_LIMITS, VIDEO_LIMITS, MediaRejected } from './inspect';
import { ingestImageBytes, ingestVideoFile, type MediaObject } from './ingest';
import { extractFrame, transcodeMp4, FFMPEG_IMPL, type VideoMp4Spec, type VideoPosterSpec } from './video';

// ─────────────────────────────────────────────────────────────────────────────
// Rendition identity + image processing (Task I/K). A rendition is a DERIVED
// immutable object: its identity is the fingerprint (spec_digest) of a canonical
// transformation spec applied to a source object. Equivalent requests collapse to
// one row (UNIQUE(workspace, source, spec_digest)); the transform output flows
// through the SAME verified ingestion path as any upload — re-hashed, inspected,
// content-addressed, workspace-deduped — so a rendition's bytes are never less
// trusted than an original's (MEDIA-05/06/K). The source is integrity-checked
// before it is read, so a corrupted source never silently produces a rendition.
// ─────────────────────────────────────────────────────────────────────────────

export const IMAGE_IMPL = `sharp-${sharp.versions.sharp}`;

export type ImagePreset = 'thumbnail' | 'preview';
type ImageSpec = {
  v: 1; op: 'image'; preset: ImagePreset;
  maxWidth: number; maxHeight: number; fit: 'inside'; enlarge: false;
  format: 'webp'; quality: number; autoOrient: true; strip: true;
};

const IMAGE_PRESETS: Record<ImagePreset, { maxWidth: number; maxHeight: number; quality: number }> = {
  thumbnail: { maxWidth: 320, maxHeight: 320, quality: 70 },
  preview: { maxWidth: 1280, maxHeight: 1280, quality: 82 },
};

export function imageSpec(preset: ImagePreset): ImageSpec {
  const p = IMAGE_PRESETS[preset];
  if (!p) throw new MediaRejected(`unknown image preset: ${preset}`);
  return { v: 1, op: 'image', preset, maxWidth: p.maxWidth, maxHeight: p.maxHeight, fit: 'inside', enlarge: false, format: 'webp', quality: p.quality, autoOrient: true, strip: true };
}

/** Canonical JSON with sorted keys — the stable fingerprint input (MEDIA-K). */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}
export function specDigest(spec: object): string {
  return createHash('sha256').update(canonical(spec)).digest('hex');
}

export type RenderedImage = { bytes: Buffer; width: number; height: number; format: string };

/** Apply the canonical image spec with sharp: auto-orient, bounded resize, format
 *  conversion, metadata minimization (no .withMetadata → EXIF/GPS dropped). */
export async function renderImage(source: Buffer, spec: ImageSpec): Promise<RenderedImage> {
  // animated:false flattens an animated source to its first frame for a still rendition.
  let img = sharp(source, { limitInputPixels: IMAGE_LIMITS.maxPixels, animated: false });
  if (spec.autoOrient) img = img.rotate();                      // EXIF orientation → pixels, then stripped
  img = img.resize({ width: spec.maxWidth, height: spec.maxHeight, fit: spec.fit, withoutEnlargement: !spec.enlarge });
  if (spec.format === 'webp') img = img.webp({ quality: spec.quality });
  let out;
  try { out = await img.toBuffer({ resolveWithObject: true }); }
  catch { throw new MediaRejected('image rendition could not be produced'); }
  return { bytes: out.data, width: out.info.width, height: out.info.height, format: out.info.format };
}

export type RenditionRow = {
  id: string; workspace_id: string; source_object_id: string; result_object_id: string | null;
  preset: string; spec_digest: string; impl_version: string;
  width: number | null; height: number | null; format: string | null;
};
export type RenditionResult = { rendition: RenditionRow; object: MediaObject | null; deduped: boolean };

/** Reserve the idempotent identity row for a preset rendition of a source object,
 *  WITHOUT processing it (the durable worker enqueues against this row). */
export async function reserveRenditionFor(workspaceId: string, source: MediaObject, preset: ImagePreset | VideoPreset): Promise<RenditionRow> {
  if (source.media_kind === 'image') { const spec = imageSpec(preset as ImagePreset); return reserveRendition(workspaceId, source.id, specDigest(spec), preset, spec, IMAGE_IMPL); }
  const spec = videoSpec(preset as VideoPreset); return reserveRendition(workspaceId, source.id, specDigest(spec), preset, spec, FFMPEG_IMPL);
}

/** Reserve (or look up) the idempotent rendition identity row. */
async function reserveRendition(workspaceId: string, sourceId: string, sd: string, preset: string, spec: object, impl: string): Promise<RenditionRow> {
  const ins = await q<RenditionRow>(
    `INSERT INTO media_renditions(id,workspace_id,source_object_id,preset,spec_digest,spec,impl_version)
     VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (workspace_id, source_object_id, spec_digest) DO NOTHING
     RETURNING *`,
    [randomUUID(), workspaceId, sourceId, preset, sd, JSON.stringify(spec), impl]);
  return ins.rows[0]
    ?? (await q<RenditionRow>(`SELECT * FROM media_renditions WHERE workspace_id=$1 AND source_object_id=$2 AND spec_digest=$3`, [workspaceId, sourceId, sd])).rows[0];
}

/** Idempotently create (or return the existing) image rendition of a committed
 *  source object. Safe to call concurrently: the UNIQUE(workspace, source,
 *  spec_digest) row coalesces requests and identical output bytes dedup to one
 *  physical object, so a double run yields the same rendition + result object. */
export async function createImageRendition(input: {
  workspaceId: string; source: MediaObject; preset: ImagePreset; userId?: string;
}, storage: StorageAdapter = getStorage()): Promise<RenditionResult> {
  const { workspaceId, source, preset } = input;
  if (source.media_kind !== 'image') throw new MediaRejected(`cannot image-process a ${source.media_kind} object`);
  const spec = imageSpec(preset);
  const sd = specDigest(spec);
  let rendition = await reserveRendition(workspaceId, source.id, sd, preset, spec, IMAGE_IMPL);

  // Already produced → return it unchanged (idempotent, no re-render).
  if (rendition.result_object_id) {
    const object = (await q<MediaObject>(`SELECT * FROM media_objects WHERE id=$1`, [rendition.result_object_id])).rows[0] ?? null;
    return { rendition, object, deduped: true };
  }

  // Never read a source whose stored bytes no longer match its pinned digest.
  if (!(await storage.verifyObjectIntegrity(source.storage_key, source.content_digest)))
    throw new MediaRejected('source object failed integrity verification; refusing to process');

  const src = await storage.getObject(source.storage_key);
  const rendered = await renderImage(src, spec);
  const out = await ingestImageBytes({ workspaceId, userId: input.userId, bytes: rendered.bytes, declaredMime: `image/${rendered.format}`, declaredFilename: `${preset}.${rendered.format}` }, storage);

  // Link the result; source and result share the workspace (FK-enforced).
  const upd = await q<RenditionRow>(
    `UPDATE media_renditions SET result_object_id=$2,width=$3,height=$4,format=$5
     WHERE id=$1 RETURNING *`,
    [rendition.id, out.object.id, rendered.width, rendered.height, rendered.format]);
  rendition = upd.rows[0];
  await logEvent(workspaceId, 'media.rendition.created', `${preset} ${rendered.width}x${rendered.height} ${rendered.format}`, rendition.id).catch(() => {});
  return { rendition, object: out.object, deduped: out.deduped };
}

// ── Video renditions (Task J) ─────────────────────────────────────────────────

export type VideoPreset = 'poster' | 'mp4_720';

export function videoSpec(preset: VideoPreset): VideoPosterSpec | VideoMp4Spec {
  if (preset === 'poster') return { v: 1, op: 'video', preset: 'poster', atSeconds: 0 };
  if (preset === 'mp4_720') return { v: 1, op: 'video', preset: 'mp4_720', maxWidth: 1280, maxHeight: 720, vcodec: 'h264', acodec: 'aac', crf: 23, maxDurationSeconds: VIDEO_LIMITS.maxDurationSeconds, container: 'mp4' };
  throw new MediaRejected(`unknown video preset: ${preset}`);
}

/** Stream a committed object's bytes to a fresh temp file (never the whole object
 *  in memory). Returns the path + a cleanup the caller must run. */
async function materialize(storage: StorageAdapter, key: string, ext: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 's2s2s-src-'));
  const path = join(dir, `src.${ext}`);
  await pipeline(await storage.createReadStream(key), createWriteStream(path));
  return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Idempotently create a video rendition: `poster` (a still IMAGE finished by the
 *  image pipeline) or `mp4_720` (a bounded H.264/AAC VIDEO). Same identity + dedup
 *  guarantees as images; source integrity is verified before any bytes are read. */
export async function createVideoRendition(input: {
  workspaceId: string; source: MediaObject; preset: VideoPreset; userId?: string;
}, storage: StorageAdapter = getStorage()): Promise<RenditionResult> {
  const { workspaceId, source, preset } = input;
  if (source.media_kind !== 'video') throw new MediaRejected(`cannot video-process a ${source.media_kind} object`);
  const spec = videoSpec(preset);
  const sd = specDigest(spec);
  let rendition = await reserveRendition(workspaceId, source.id, sd, preset, spec, FFMPEG_IMPL);

  if (rendition.result_object_id) {
    const object = (await q<MediaObject>(`SELECT * FROM media_objects WHERE id=$1`, [rendition.result_object_id])).rows[0] ?? null;
    return { rendition, object, deduped: true };
  }
  if (!(await storage.verifyObjectIntegrity(source.storage_key, source.content_digest)))
    throw new MediaRejected('source object failed integrity verification; refusing to process');

  const src = await materialize(storage, source.storage_key, 'mp4');
  try {
    let out: { object: MediaObject; deduped: boolean };
    let w: number | null, h: number | null, fmt: string, codec: object;
    if (preset === 'poster') {
      const frame = await extractFrame(src.path, (spec as VideoPosterSpec).atSeconds);
      const rendered = await renderImage(frame, imageSpec('preview'));   // image pipeline owns the still
      out = await ingestImageBytes({ workspaceId, userId: input.userId, bytes: rendered.bytes, declaredMime: `image/${rendered.format}`, declaredFilename: 'poster.webp' }, storage);
      w = rendered.width; h = rendered.height; fmt = rendered.format; codec = {};
    } else {
      const t = await transcodeMp4(src.path, spec as VideoMp4Spec);
      try {
        out = await ingestVideoFile({ workspaceId, userId: input.userId, path: t.path, declaredMime: 'video/mp4', declaredFilename: 'rendition.mp4' }, storage);
      } finally { await t.cleanup(); }
      w = out.object.width; h = out.object.height; fmt = 'mp4';
      codec = (out.object as unknown as { inspection?: { codec?: object } }).inspection?.codec ?? {};
    }
    const upd = await q<RenditionRow>(
      `UPDATE media_renditions SET result_object_id=$2,width=$3,height=$4,format=$5,codec=$6 WHERE id=$1 RETURNING *`,
      [rendition.id, out.object.id, w, h, fmt, JSON.stringify(codec)]);
    rendition = upd.rows[0];
    await logEvent(workspaceId, 'media.rendition.created', `${preset} ${w}x${h} ${fmt}`, rendition.id).catch(() => {});
    return { rendition, object: out.object, deduped: out.deduped };
  } finally { await src.cleanup(); }
}
