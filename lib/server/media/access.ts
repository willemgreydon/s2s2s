import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { q } from '../db';
import { getStorage, type StorageAdapter } from '../storage/index';
import { MediaRejected, type MediaKind } from './inspect';

// ─────────────────────────────────────────────────────────────────────────────
// Canonical media access (Task M/O shared). Resolving an immutable object's bytes
// for ANY consumer — private preview, provider dispatch, publication preflight —
// goes through here so the integrity guarantee is written once. The central rule:
// bytes are read exactly ONCE into a temp file we control while being hashed, and
// the hash is asserted against the pinned digest. The file handed back IS the file
// that was hashed — there is no check-then-reopen, so a consumer always receives
// the exact verified bytes (no time-of-check/time-of-use gap, MEDIA-05/O).
// ─────────────────────────────────────────────────────────────────────────────

const DIGEST = /^[a-f0-9]{64}$/;

export type StoredObject = {
  id: string; workspace_id: string; storage_backend: string; storage_key: string;
  content_digest: string; byte_size: string; mime_type: string; media_kind: MediaKind;
  width: number | null; height: number | null; duration_seconds: string | null; status: string;
};

/** Load a committed media object, ALWAYS workspace-scoped (no cross-workspace oracle). */
export async function loadObject(workspaceId: string, objectId: string): Promise<StoredObject | null> {
  return (await q<StoredObject>(
    `SELECT id,workspace_id,storage_backend,storage_key,content_digest,byte_size,mime_type,media_kind,width,height,duration_seconds,status
       FROM media_objects WHERE id=$1 AND workspace_id=$2`, [objectId, workspaceId])).rows[0] ?? null;
}

/** Resolve the result object of a rendition, within a workspace and bound to its source. */
export async function loadRenditionObject(workspaceId: string, sourceObjectId: string, renditionId: string): Promise<StoredObject | null> {
  const r = (await q<{ result_object_id: string | null }>(
    `SELECT result_object_id FROM media_renditions WHERE id=$1 AND workspace_id=$2 AND source_object_id=$3`,
    [renditionId, workspaceId, sourceObjectId])).rows[0];
  if (!r?.result_object_id) return null;
  return loadObject(workspaceId, r.result_object_id);
}

export type Materialized = { path: string; digest: string; mimeType: string; byteSize: number; cleanup: () => Promise<void> };

/** Read `source` once into a fresh temp file, hashing as the bytes pass through,
 *  and assert they hash to `expectedDigest`. Throws MediaRejected on any
 *  absence/mismatch and leaves no temp file behind. */
export async function materializeAndVerify(source: () => Promise<Readable> | Readable, expectedDigest: string, mimeType: string): Promise<Materialized> {
  if (!DIGEST.test(expectedDigest)) throw new MediaRejected('refusing to materialize media without a valid pinned digest');
  const dir = await mkdtemp(join(tmpdir(), 's2s2s-mat-'));
  const path = join(dir, 'bytes');
  const cleanup = () => rm(dir, { recursive: true, force: true });
  const hash = createHash('sha256');
  let size = 0;
  try {
    const stream = await source();
    await pipeline(
      stream,
      async function* (src) { for await (const c of src) { const b = c as Buffer; hash.update(b); size += b.length; yield b; } },
      createWriteStream(path),
    );
  } catch { await cleanup(); throw new MediaRejected('object bytes are missing or unreadable'); }
  const digest = hash.digest('hex');
  if (digest !== expectedDigest) { await cleanup(); throw new MediaRejected('object bytes do not match the pinned digest (corrupted or tampered)'); }
  return { path, digest, mimeType, byteSize: size, cleanup };
}

/** Materialize a committed immutable object's bytes against its own content digest. */
export function materializeObject(obj: StoredObject, storage: StorageAdapter = getStorage()): Promise<Materialized> {
  return materializeAndVerify(() => storage.createReadStream(obj.storage_key), obj.content_digest, obj.mime_type);
}

/** Materialize a legacy on-disk asset (object_id NULL) against its pinned digest.
 *  This is the ONE executable compatibility path: it provides the SAME integrity
 *  guarantee as a canonical object (read-once + digest assertion), never a weaker
 *  "the file exists" check. */
export function materializeLegacyPath(storagePath: string, pinnedDigest: string, mimeType: string): Promise<Materialized> {
  return materializeAndVerify(() => createReadStream(storagePath), pinnedDigest, mimeType);
}
