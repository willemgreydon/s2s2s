import { pool, q, logEvent } from '../db';
import { getStorage, type StorageAdapter } from '../storage/index';

// ─────────────────────────────────────────────────────────────────────────────
// Conservative, reference-safe media GC (Task R). Two stages, each re-checking
// references under the row lock so a concurrent import/rendition/delivery can
// never lose its bytes:
//   1. collectOrphans  — committed objects with NO live reference and older than a
//                        grace window are TOMBSTONED (not deleted). An object is
//                        "referenced" by: an asset (asset.object_id), a rendition
//                        (source or result), or a non-revoked, unexpired delivery
//                        authorization. An upload row is provenance only — it never
//                        protects, but its FK is cleared before a physical delete.
//   2. sweepTombstoned — objects tombstoned longer than a (second) grace window are
//                        physically deleted: storage bytes first, then the row (so
//                        identical bytes can be freshly re-ingested later).
// The grace windows mean a just-committed object (e.g. a rendition output whose
// link write has not landed yet) is never a GC candidate.
// ─────────────────────────────────────────────────────────────────────────────

const UNREFERENCED = `
  NOT EXISTS (SELECT 1 FROM assets a WHERE a.object_id=o.id)
  AND NOT EXISTS (SELECT 1 FROM media_renditions r WHERE r.source_object_id=o.id OR r.result_object_id=o.id)
  AND NOT EXISTS (SELECT 1 FROM media_delivery_authorizations d WHERE d.object_id=o.id AND d.revoked_at IS NULL AND d.expires_at>now())`;

/** Stage 1: tombstone committed objects that are unreferenced and older than
 *  `graceMinutes`. Each candidate is re-checked under FOR UPDATE. Returns count. */
export async function collectOrphans(graceMinutes = 1440, limit = 100): Promise<number> {
  const rows = (await q<{ id: string }>(
    `SELECT o.id FROM media_objects o
      WHERE o.status='committed' AND o.created_at < now()-make_interval(mins=>$1) AND ${UNREFERENCED}
      ORDER BY o.created_at LIMIT $2`, [graceMinutes, limit])).rows;
  let n = 0;
  for (const { id } of rows) {
    const done = await tx(async c => {
      const locked = (await c.query(
        `SELECT 1 FROM media_objects o WHERE o.id=$1 AND o.status='committed' AND ${UNREFERENCED} FOR UPDATE`, [id])).rowCount;
      if (!locked) return false; // became referenced between scan and lock — spare it
      await c.query(`UPDATE media_objects SET status='tombstoned',tombstoned_at=now() WHERE id=$1`, [id]);
      return true;
    });
    if (done) n++;
  }
  return n;
}

/** Stage 2: physically delete objects tombstoned longer than `graceMinutes`. The
 *  reference re-check is repeated (an object can never be un-tombstoned, but this
 *  stays conservative). Storage bytes are removed before the row. Returns count. */
export async function sweepTombstoned(graceMinutes = 1440, limit = 100, storage: StorageAdapter = getStorage()): Promise<number> {
  const rows = (await q<{ id: string; workspace_id: string; storage_key: string }>(
    `SELECT o.id,o.workspace_id,o.storage_key FROM media_objects o
      WHERE o.status='tombstoned' AND o.tombstoned_at < now()-make_interval(mins=>$1) AND ${UNREFERENCED}
      ORDER BY o.tombstoned_at LIMIT $2`, [graceMinutes, limit])).rows;
  let n = 0;
  for (const row of rows) {
    // Delete bytes first; a crash here leaves a tombstoned row whose bytes are gone,
    // which the next sweep finishes (idempotent) — never an asset pointing at nothing.
    await storage.deleteObject(row.storage_key).catch(() => {});
    const done = await tx(async c => {
      const locked = (await c.query(
        `SELECT 1 FROM media_objects o WHERE o.id=$1 AND o.status='tombstoned' AND ${UNREFERENCED} FOR UPDATE`, [row.id])).rowCount;
      if (!locked) return false;
      await c.query(`UPDATE media_uploads SET object_id=NULL WHERE object_id=$1`, [row.id]); // clear provenance FK
      await c.query(`DELETE FROM media_objects WHERE id=$1`, [row.id]);
      return true;
    });
    if (done) { n++; await logEvent(row.workspace_id, 'media.object.collected', 'GC removed an unreferenced object', row.id).catch(() => {}); }
  }
  return n;
}

async function tx<T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
