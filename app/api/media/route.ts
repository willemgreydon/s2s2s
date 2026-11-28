import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSameOrigin, requireUser, requirePermission, responseError } from '@/lib/server/auth';
import { q } from '@/lib/server/db';
import { loadMediaConfig } from '@/lib/server/storage/config';
import { ingestImageBytes, ingestVideoFile } from '@/lib/server/media/ingest';
import { sniffKind, MediaRejected } from '@/lib/server/media/inspect';
export const runtime = 'nodejs';

// Media API (Task S/T). GET lists a workspace's committed objects + their
// renditions (with the ACTUAL processing status, never a fabricated percentage);
// POST ingests an uploaded asset through canonical verified ingestion. Both are
// strictly workspace-scoped and permission-gated (content.read / content.create —
// media is part of the content domain; the Phase-02 matrix has no separate
// media.read). Bytes themselves are fetched via /api/media/[id].
const UUID = /^[0-9a-f-]{36}$/i;

type ObjRow = { id: string; mime_type: string; media_kind: string; width: number | null; height: number | null;
  duration_seconds: string | null; byte_size: string; created_at: string };
type RendRow = { id: string; source_object_id: string; preset: string; result_object_id: string | null;
  width: number | null; height: number | null; format: string | null; job_status: string | null; job_stage: string | null };

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get('workspaceId') || '';
    if (!UUID.test(workspaceId)) return new Response('Bad request', { status: 400 });
    const user = await requireUser();
    await requirePermission(user.id, workspaceId, 'content.read');

    // Primary (source) objects only: a rendition's RESULT object is a committed
    // media_object too, but it belongs nested under its source — never as its own
    // top-level library tile.
    const objects = (await q<ObjRow>(
      `SELECT o.id,o.mime_type,o.media_kind,o.width,o.height,o.duration_seconds::text AS duration_seconds,o.byte_size::text AS byte_size,o.created_at
         FROM media_objects o
         WHERE o.workspace_id=$1 AND o.status='committed'
           AND NOT EXISTS (SELECT 1 FROM media_renditions r WHERE r.workspace_id=o.workspace_id AND r.result_object_id=o.id)
         ORDER BY o.created_at DESC LIMIT 500`, [workspaceId])).rows;
    // Each rendition carries the live job's real status/stage so the UI shows an
    // honest "queued / processing / completed / failed" — not a made-up progress bar.
    const renditions = (await q<RendRow>(
      `SELECT r.id,r.source_object_id,r.preset,r.result_object_id,r.width,r.height,r.format,
              j.status AS job_status,j.stage AS job_stage
         FROM media_renditions r
         LEFT JOIN media_processing_jobs j ON j.workspace_id=r.workspace_id AND j.rendition_id=r.id
         WHERE r.workspace_id=$1 ORDER BY r.created_at`, [workspaceId])).rows;
    const bySource = new Map<string, RendRow[]>();
    for (const r of renditions) (bySource.get(r.source_object_id) ?? bySource.set(r.source_object_id, []).get(r.source_object_id)!).push(r);
    return Response.json({
      objects: objects.map(o => ({ ...o, byteSize: Number(o.byte_size), durationSeconds: o.duration_seconds ? Number(o.duration_seconds) : null, renditions: bySource.get(o.id) ?? [] })),
    });
  } catch (e) { return responseError(e); }
}

/** Upload one asset. Raw body bytes; `workspaceId` + `filename` as query params.
 *  Media type is decided by inspecting the BYTES (declared mime/extension are
 *  advisory only). Returns honest validation feedback (422 MediaRejected). */
export async function POST(request: Request) {
  let tmp: string | null = null;
  try {
    await assertSameOrigin();
    const user = await requireUser();
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get('workspaceId') || '';
    const filename = (url.searchParams.get('filename') || 'upload').slice(0, 255);
    if (!UUID.test(workspaceId)) return new Response('Bad request', { status: 400 });
    await requirePermission(user.id, workspaceId, 'content.create'); // uploading is authoring media

    const cfg = loadMediaConfig();
    const buf = Buffer.from(await request.arrayBuffer());
    if (buf.length === 0) return Response.json({ error: 'empty upload' }, { status: 422 });
    if (buf.length > cfg.maxUploadBytes) return Response.json({ error: `exceeds ${cfg.maxUploadBytes}-byte upload limit` }, { status: 413 });

    const kind = sniffKind(buf);
    if (!kind) return Response.json({ error: 'unrecognized or disallowed media type' }, { status: 422 });

    let result;
    if (kind.kind === 'image') {
      result = await ingestImageBytes({ workspaceId, userId: user.id, bytes: buf, declaredMime: kind.mime, declaredFilename: filename });
    } else {
      const dir = await mkdtemp(join(tmpdir(), 's2s2s-up-')); tmp = dir;
      const path = join(dir, 'upload');
      await writeFile(path, buf);
      result = await ingestVideoFile({ workspaceId, userId: user.id, path, declaredMime: kind.mime, declaredFilename: filename });
    }
    const o = result.object;
    return Response.json({
      id: o.id, mediaKind: o.media_kind, mimeType: o.mime_type, width: o.width, height: o.height,
      durationSeconds: o.duration_seconds ? Number(o.duration_seconds) : null, byteSize: Number(o.byte_size), deduped: result.deduped,
    }, { status: 201 });
  } catch (e) {
    if (e instanceof MediaRejected) return Response.json({ error: e.message }, { status: 422 });
    return responseError(e);
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
