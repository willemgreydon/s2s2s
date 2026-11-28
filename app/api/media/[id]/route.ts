import { Readable } from 'node:stream';
import { assertSameOrigin, requireUser, requirePermission, responseError } from '@/lib/server/auth';
import { loadObject, loadRenditionObject, type StoredObject } from '@/lib/server/media/access';
import { getStorage } from '@/lib/server/storage/index';
import { enqueueRendition } from '@/lib/server/media/jobs';
import type { ImagePreset, VideoPreset } from '@/lib/server/media/renditions';
import type { MediaObject } from '@/lib/server/media/ingest';
export const runtime = 'nodejs';

const IMAGE_PRESETS = new Set<ImagePreset>(['thumbnail', 'preview']);
const VIDEO_PRESETS = new Set<VideoPreset>(['poster', 'mp4_720']);

// Authorized PRIVATE media delivery (Task M). Only a member of the object's
// workspace with content-read permission may fetch it. The object must be a
// committed immutable object (never a quarantine object, never a filesystem path).
// Bytes are streamed through the storage adapter by derived key only; there is no
// fallback to a legacy/unsafe location. Video supports HTTP range requests.
const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get('workspaceId') || '';
    const renditionId = url.searchParams.get('rendition') || '';
    if (!UUID.test(id) || !UUID.test(workspaceId)) return new Response('Not found', { status: 404 });

    const user = await requireUser();
    await requirePermission(user.id, workspaceId, 'content.read'); // membership + media-read

    // object ownership is workspace-scoped: loadObject only resolves within workspace
    let obj: StoredObject | null = await loadObject(workspaceId, id);
    if (!obj) return new Response('Not found', { status: 404 });
    if (renditionId) {
      if (!UUID.test(renditionId)) return new Response('Not found', { status: 404 });
      obj = await loadRenditionObject(workspaceId, id, renditionId); // must be a rendition OF this source
      if (!obj) return new Response('Not found', { status: 404 });
    }
    if (obj.status !== 'committed') return new Response('Not found', { status: 404 }); // never serve a tombstoned/unready object

    const storage = getStorage();
    const size = Number(obj.byte_size);
    const baseHeaders: Record<string, string> = {
      'Content-Type': obj.mime_type,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
      'Accept-Ranges': obj.media_kind === 'video' ? 'bytes' : 'none',
    };

    const range = obj.media_kind === 'video' ? parseRange(request.headers.get('range'), size) : null;
    if (range) {
      const stream = await storage.createReadStream(obj.storage_key, { start: range.start, end: range.end });
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        status: 206,
        headers: { ...baseHeaders, 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': String(range.end - range.start + 1) },
      });
    }
    const stream = await storage.createReadStream(obj.storage_key);
    return new Response(Readable.toWeb(stream) as ReadableStream, { headers: { ...baseHeaders, 'Content-Length': String(size) } });
  } catch (e) { return responseError(e); }
}

/** Request (or coalesce onto) a durable rendition job for a supported preset of
 *  this source object. The job is processed by the media worker (idempotent,
 *  single-flight); poll GET /api/media to observe its real status. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await assertSameOrigin();
    const { id } = await params;
    const body = await request.json().catch(() => ({})) as { workspaceId?: string; preset?: string };
    const workspaceId = body.workspaceId || '';
    const preset = body.preset || '';
    if (!UUID.test(id) || !UUID.test(workspaceId)) return new Response('Not found', { status: 404 });

    const user = await requireUser();
    await requirePermission(user.id, workspaceId, 'content.create'); // requesting a derived asset is authoring

    const obj = await loadObject(workspaceId, id);
    if (!obj || obj.status !== 'committed') return new Response('Not found', { status: 404 });
    const valid = obj.media_kind === 'image' ? IMAGE_PRESETS.has(preset as ImagePreset) : VIDEO_PRESETS.has(preset as VideoPreset);
    if (!valid) return Response.json({ error: `unsupported preset "${preset}" for ${obj.media_kind}` }, { status: 422 });

    const { jobId, renditionId } = await enqueueRendition({ workspaceId, source: obj as unknown as MediaObject, preset: preset as ImagePreset | VideoPreset });
    return Response.json({ jobId, renditionId, status: 'queued' }, { status: 202 });
  } catch (e) { return responseError(e); }
}

/** Parse a single `bytes=start-end` range against a known size; null if absent/invalid. */
function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start = m[1] ? Number(m[1]) : size - Number(m[2]);
  let end = m[1] && m[2] ? Number(m[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  start = Math.max(0, start); end = Math.min(end, size - 1);
  if (start > end) return null;
  return { start, end };
}
