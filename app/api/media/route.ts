import { requireUser, requirePermission, responseError } from '@/lib/server/auth';
import { q } from '@/lib/server/db';
export const runtime = 'nodejs';

// Media listing API (Task S). A workspace member with content-read may enumerate
// that workspace's committed media objects and the renditions produced from them.
// Metadata only — bytes are fetched via /api/media/[id]. Strictly workspace-scoped.
const UUID = /^[0-9a-f-]{36}$/i;

type ObjRow = { id: string; mime_type: string; media_kind: string; width: number | null; height: number | null;
  byte_size: string; created_at: string };
type RendRow = { id: string; source_object_id: string; preset: string; result_object_id: string | null;
  width: number | null; height: number | null; format: string | null };

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get('workspaceId') || '';
    if (!UUID.test(workspaceId)) return new Response('Bad request', { status: 400 });
    const user = await requireUser();
    await requirePermission(user.id, workspaceId, 'content.read');

    const objects = (await q<ObjRow>(
      `SELECT id,mime_type,media_kind,width,height,byte_size::text AS byte_size,created_at
         FROM media_objects WHERE workspace_id=$1 AND status='committed' ORDER BY created_at DESC LIMIT 500`, [workspaceId])).rows;
    const renditions = (await q<RendRow>(
      `SELECT id,source_object_id,preset,result_object_id,width,height,format
         FROM media_renditions WHERE workspace_id=$1 ORDER BY created_at`, [workspaceId])).rows;
    const bySource = new Map<string, RendRow[]>();
    for (const r of renditions) (bySource.get(r.source_object_id) ?? bySource.set(r.source_object_id, []).get(r.source_object_id)!).push(r);
    return Response.json({
      objects: objects.map(o => ({ ...o, byteSize: Number(o.byte_size), renditions: bySource.get(o.id) ?? [] })),
    });
  } catch (e) { return responseError(e); }
}
