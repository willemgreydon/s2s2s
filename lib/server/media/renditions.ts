import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { q, logEvent } from '../db';
import { getStorage, type StorageAdapter } from '../storage/index';
import { IMAGE_LIMITS, MediaRejected } from './inspect';
import { ingestImageBytes, type MediaObject } from './ingest';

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

  // Reserve/lookup the idempotent rendition identity.
  const ins = await q<RenditionRow>(
    `INSERT INTO media_renditions(id,workspace_id,source_object_id,preset,spec_digest,spec,impl_version)
     VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (workspace_id, source_object_id, spec_digest) DO NOTHING
     RETURNING *`,
    [randomUUID(), workspaceId, source.id, preset, sd, JSON.stringify(spec), IMAGE_IMPL]);
  let rendition = ins.rows[0]
    ?? (await q<RenditionRow>(`SELECT * FROM media_renditions WHERE workspace_id=$1 AND source_object_id=$2 AND spec_digest=$3`, [workspaceId, source.id, sd])).rows[0];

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
