import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, lstat, open } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { q } from '../db';
import { getStorage, type StorageAdapter } from '../storage/index';
import { loadMediaConfig } from '../storage/config';
import { ingestImageBytes, ingestVideoFile } from './ingest';
import { inspectImage, inspectVideoFile, sniffKind, MediaRejected } from './inspect';

// ─────────────────────────────────────────────────────────────────────────────
// Legacy asset remediation (Task P). A guarded, operator-run workflow that lifts
// pre-canonical assets (object_id NULL, mutable storage_path + a historical
// content_digest) onto the immutable object store — but ONLY where the current
// bytes are provably the exact bytes the historical digest attests to. Anything
// uncertain is preserved and left blocked; nothing historical is rewritten; no
// legacy file is ever deleted; immutable revision bindings are never mutated.
//
// Binding an object to an asset whose historical digest matches the real bytes
// is safe BECAUSE the editorial approval was made against that digest — the
// canonical bytes are identical to the approved bytes, so publication integrity
// is preserved, not re-authorized. An asset with no reliable digest, a mismatch,
// an unsafe path or missing bytes is never retroactively authorized.
// ─────────────────────────────────────────────────────────────────────────────

const DIGEST = /^[a-f0-9]{64}$/;

export type Verdict =
  | 'remediable'      // bytes match the historical digest and are a supported format
  | 'missing_digest'  // no reliable historical digest → provenance uncertain, blocked
  | 'missing_file'    // source bytes absent/unreadable
  | 'digest_mismatch' // current bytes differ from the historical digest, blocked
  | 'unsafe_path'     // storage_path rejected (sentinel / traversal / symlink / outside roots)
  | 'unsupported';    // bytes present + digest matches but not an accepted media format

export type RemediationMode = 'inspect' | 'dry-run' | 'commit';

export type AssetReport = {
  assetId: string; workspaceId: string; name: string; verdict: Verdict;
  objectId?: string; remediated?: boolean; detail?: string;
};

type LegacyRow = { id: string; workspace_id: string; name: string; mime_type: string; storage_path: string; content_digest: string | null };

/** Structural safety of a legacy storage_path — no filesystem access: it must be a
 *  real path (not an `object://` canonical sentinel), free of traversal/NUL, and
 *  resolve INSIDE one of the allowed roots. (Existence + symlink are checked
 *  separately so a missing file is not misreported as an unsafe path.) */
function structuralPathSafe(storagePath: string, allowedRoots: string[]): boolean {
  if (!storagePath || storagePath.startsWith('object://') || storagePath.includes('\0')) return false;
  if (storagePath.split(/[\\/]/).some(s => s === '..')) return false;
  const p = resolve(storagePath);
  return allowedRoots.some(r => { const rr = resolve(r); return p === rr || p.startsWith(rr + sep); });
}

async function hashFile(path: string): Promise<string | null> {
  try {
    const h = createHash('sha256');
    await pipeline(createReadStream(path), async function (s) { for await (const c of s) h.update(c as Buffer); });
    return h.digest('hex');
  } catch { return null; }
}

/** Read the first `n` bytes of a file for magic-byte sniffing (no full load). */
async function readHead(path: string, n: number): Promise<Buffer | null> {
  try {
    const fh = await open(path, 'r');
    try { const buf = Buffer.alloc(n); const { bytesRead } = await fh.read(buf, 0, n, 0); return buf.subarray(0, bytesRead); }
    finally { await fh.close(); }
  } catch { return null; }
}

async function classify(a: LegacyRow, opts: RemediateOptions, storage: StorageAdapter): Promise<AssetReport> {
  const base = { assetId: a.id, workspaceId: a.workspace_id, name: a.name };
  if (!structuralPathSafe(a.storage_path, opts.allowedRoots))
    return { ...base, verdict: 'unsafe_path', detail: 'storage_path rejected (sentinel/traversal/outside allowed roots)' };
  if (!a.content_digest || !DIGEST.test(a.content_digest))
    return { ...base, verdict: 'missing_digest', detail: 'no reliable historical digest — provenance uncertain, left blocked' };

  const maxBytes = opts.maxBytes ?? loadMediaConfig().maxUploadBytes;
  let size: number;
  try {
    const st = await lstat(a.storage_path);
    if (st.isSymbolicLink()) return { ...base, verdict: 'unsafe_path', detail: 'storage_path is a symlink — refusing to read through it' };
    if (!st.isFile()) return { ...base, verdict: 'missing_file', detail: 'source bytes missing or unreadable' };
    size = st.size;
  } catch { return { ...base, verdict: 'missing_file', detail: 'source bytes missing or unreadable' }; }
  if (size > maxBytes) return { ...base, verdict: 'unsupported', detail: `exceeds upload ceiling (${size} > ${maxBytes} bytes)` };

  const actual = await hashFile(a.storage_path);
  if (actual === null) return { ...base, verdict: 'missing_file', detail: 'source bytes missing or unreadable' };
  if (actual !== a.content_digest)
    return { ...base, verdict: 'digest_mismatch', detail: 'current bytes differ from the historical digest — not authorizing this file' };

  const head = await readHead(a.storage_path, 512);
  const kind = head ? sniffKind(head) : null;
  if (!kind) return { ...base, verdict: 'unsupported', detail: 'bytes are not a recognized/accepted media container' };

  // Confirm the format is actually decodable/accepted (not just a matching magic number).
  try {
    if (kind.kind === 'image') await inspectImage(await readFile(a.storage_path));
    else await inspectVideoFile(a.storage_path);
  } catch (e) {
    return { ...base, verdict: 'unsupported', detail: e instanceof MediaRejected ? e.message : 'inspection failed' };
  }

  if (opts.mode !== 'commit')
    return { ...base, verdict: 'remediable', detail: 'bytes match the historical digest; would bind a canonical immutable object' };

  // ── Commit: ingest the exact verified bytes through canonical ingestion, then
  //    bind the resulting object to the asset (idempotent; never overwrites an
  //    already-bound asset, never touches revision bindings or approvals). ──
  let objectId: string, objectDigest: string;
  try {
    if (kind.kind === 'image') {
      const r = await ingestImageBytes({ workspaceId: a.workspace_id, bytes: await readFile(a.storage_path), declaredMime: a.mime_type, declaredFilename: a.name }, storage);
      objectId = r.object.id; objectDigest = r.object.content_digest;
    } else {
      const r = await ingestVideoFile({ workspaceId: a.workspace_id, path: a.storage_path, declaredMime: a.mime_type, declaredFilename: a.name }, storage);
      objectId = r.object.id; objectDigest = r.object.content_digest;
    }
  } catch (e) {
    return { ...base, verdict: 'unsupported', detail: `ingestion rejected: ${e instanceof MediaRejected ? e.message : 'failed'}` };
  }
  // The committed object MUST hash to the historical digest we verified; a drift
  // here means the bytes changed mid-remediation — refuse to bind.
  if (objectDigest !== a.content_digest)
    return { ...base, verdict: 'digest_mismatch', detail: 'committed object digest drifted from the historical digest — not binding' };

  const upd = await q(`UPDATE assets SET object_id=$2 WHERE id=$1 AND object_id IS NULL`, [a.id, objectId]);
  const remediated = (upd.rowCount ?? 0) > 0;
  return { ...base, verdict: 'remediable', objectId, remediated, detail: remediated ? 'bound immutable object (historical files preserved)' : 'already bound by a concurrent run' };
}

export type RemediateOptions = {
  mode: RemediationMode;
  allowedRoots: string[];
  workspaceId?: string;
  maxBytes?: number;
  storage?: StorageAdapter;
};

export type RemediationResult = { reports: AssetReport[]; counts: Record<Verdict, number> };

/** Inspect, dry-run, or commit remediation over every legacy (object_id NULL)
 *  asset — optionally scoped to one workspace. Only `commit` mutates, and only by
 *  binding a canonical object to a provably-identical legacy asset. */
export async function remediateAssets(opts: RemediateOptions): Promise<RemediationResult> {
  const storage = opts.storage ?? getStorage();
  const rows = (await q<LegacyRow>(
    `SELECT a.id,a.workspace_id,a.name,a.mime_type,a.storage_path,a.content_digest
       FROM assets a WHERE a.object_id IS NULL ${opts.workspaceId ? 'AND a.workspace_id=$1' : ''}
       ORDER BY a.created_at`, opts.workspaceId ? [opts.workspaceId] : [])).rows;
  const reports: AssetReport[] = [];
  for (const a of rows) reports.push(await classify(a, opts, storage));
  const counts = { remediable: 0, missing_digest: 0, missing_file: 0, digest_mismatch: 0, unsafe_path: 0, unsupported: 0 } as Record<Verdict, number>;
  for (const r of reports) counts[r.verdict]++;
  return { reports, counts };
}
