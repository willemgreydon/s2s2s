import { Readable } from 'node:stream';
import { requireUser, requirePermission, responseError } from '@/lib/server/auth';
import { loadObject, loadRenditionObject, type StoredObject } from '@/lib/server/media/access';
import { getStorage } from '@/lib/server/storage/index';
export const runtime = 'nodejs';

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
