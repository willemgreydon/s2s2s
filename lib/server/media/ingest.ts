import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { pool, q, logEvent } from '../db';
import { getStorage, objectKey, type StorageAdapter } from '../storage/index';
import { inspectImage, inspectVideoFile, MediaRejected, type Inspection } from './inspect';

// ─────────────────────────────────────────────────────────────────────────────
// Canonical media ingestion (Task E/H). Untrusted bytes become a trusted,
// immutable, verified media_object only after: full receipt -> re-count -> hash
// -> binary inspection -> commit to content-addressed storage -> transactional
// metadata. Identical bytes in a workspace dedup to one physical object. The
// exact bytes hashed are the exact bytes committed (MEDIA-05): storage.putObject
// re-hashes and we assert equality.
//
// Cross-system ordering (MEDIA-12/Task R): inspect, then commit bytes (idempotent,
// content-addressed), then write DB. A crash after the storage write leaves a
// content-addressed orphan that GC reclaims — never a half-trusted object.
// ─────────────────────────────────────────────────────────────────────────────

export type MediaObject = {
  id: string; workspace_id: string; storage_backend: string; storage_key: string;
  storage_version: string | null; content_digest: string; byte_size: string;
  mime_type: string; media_kind: string; width: number | null; height: number | null;
  duration_seconds: string | null;
};
export type IngestResult = { object: MediaObject; deduped: boolean; uploadId: string };

async function createUpload(workspaceId: string, userId: string | undefined, declaredMime?: string, declaredFilename?: string, declaredSize?: number): Promise<string> {
  const id = randomUUID();
  await q(`INSERT INTO media_uploads(id,workspace_id,created_by,status,declared_mime,declared_filename,declared_size)
           VALUES($1,$2,$3,'quarantined',$4,$5,$6)`,
    [id, workspaceId, userId ?? null, declaredMime ?? null, declaredFilename ?? null, declaredSize ?? null]);
  return id;
}

async function rejectUpload(uploadId: string, reason: string) {
  await q(`UPDATE media_uploads SET status='rejected',reject_reason=$2,updated_at=now() WHERE id=$1`, [uploadId, reason.slice(0, 300)]);
}

/** Persist the verified object (dedup) + finalize the upload, in one transaction. */
async function commitObject(args: {
  workspaceId: string; uploadId: string; put: { backend: string; key: string; size: number; digest: string; version?: string };
  insp: Inspection;
}): Promise<{ object: MediaObject; deduped: boolean }> {
  const { workspaceId, uploadId, put, insp } = args;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const inserted = await c.query<MediaObject>(
      `INSERT INTO media_objects(id,workspace_id,storage_backend,storage_key,storage_version,content_digest,byte_size,mime_type,media_kind,width,height,duration_seconds,inspection)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (workspace_id, content_digest) DO NOTHING
       RETURNING *`,
      [randomUUID(), workspaceId, put.backend, put.key, put.version ?? null, put.digest, put.size, insp.mimeType, insp.kind,
       insp.width ?? null, insp.height ?? null, insp.durationSeconds ?? null, JSON.stringify(insp)]);
    let object = inserted.rows[0];
    let deduped = false;
    if (!object) {
      deduped = true;
      object = (await c.query<MediaObject>(`SELECT * FROM media_objects WHERE workspace_id=$1 AND content_digest=$2`, [workspaceId, put.digest])).rows[0];
    }
    await c.query(`UPDATE media_uploads SET status='committed',object_id=$2,received_bytes=$3,received_digest=$4,updated_at=now() WHERE id=$1`,
      [uploadId, object.id, put.size, put.digest]);
    await c.query('COMMIT');
    return { object, deduped };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

/** Ingest image bytes held in memory (the common upload path). */
export async function ingestImageBytes(input: {
  workspaceId: string; userId?: string; bytes: Buffer; declaredMime?: string; declaredFilename?: string;
}, storage: StorageAdapter = getStorage()): Promise<IngestResult> {
  const uploadId = await createUpload(input.workspaceId, input.userId, input.declaredMime, input.declaredFilename, input.bytes.length);
  let insp: Inspection;
  try { insp = await inspectImage(input.bytes); }
  catch (e) { const m = e instanceof MediaRejected ? e.message : 'inspection failed'; await rejectUpload(uploadId, m); throw e instanceof MediaRejected ? e : new MediaRejected(m); }
  const digest = createHash('sha256').update(input.bytes).digest('hex');
  const key = objectKey(input.workspaceId, digest);
  const put = await storage.putObject(key, input.bytes, { contentType: insp.mimeType, expectedDigest: digest });
  if (put.digest !== digest) { await rejectUpload(uploadId, 'stored bytes differ from inspected bytes'); throw new Error('ingest: committed digest mismatch'); }
  const { object, deduped } = await commitObject({ workspaceId: input.workspaceId, uploadId, put, insp });
  await logEvent(input.workspaceId, 'media.object.committed', `${insp.mimeType} ${insp.width}x${insp.height}${deduped ? ' (dedup)' : ''}`, object.id).catch(() => {});
  return { object, deduped, uploadId };
}

/** Ingest a video from a temp FILE: inspect by path, stream-hash, stream-commit. */
export async function ingestVideoFile(input: {
  workspaceId: string; userId?: string; path: string; declaredMime?: string; declaredFilename?: string;
}, storage: StorageAdapter = getStorage()): Promise<IngestResult> {
  const size = (await stat(input.path)).size;
  const uploadId = await createUpload(input.workspaceId, input.userId, input.declaredMime, input.declaredFilename, size);
  let insp: Inspection;
  try { insp = await inspectVideoFile(input.path); }
  catch (e) { const m = e instanceof MediaRejected ? e.message : 'inspection failed'; await rejectUpload(uploadId, m); throw e instanceof MediaRejected ? e : new MediaRejected(m); }
  const hash = createHash('sha256');
  await pipeline(createReadStream(input.path), async function (s) { for await (const c of s) hash.update(c as Buffer); });
  const digest = hash.digest('hex');
  const key = objectKey(input.workspaceId, digest);
  const put = await storage.putObject(key, createReadStream(input.path), { contentType: insp.mimeType, expectedDigest: digest });
  const { object, deduped } = await commitObject({ workspaceId: input.workspaceId, uploadId, put, insp });
  await logEvent(input.workspaceId, 'media.object.committed', `${insp.mimeType} ${insp.durationSeconds}s${deduped ? ' (dedup)' : ''}`, object.id).catch(() => {});
  return { object, deduped, uploadId };
}
