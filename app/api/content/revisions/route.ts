import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { createRevision } from '@/lib/server/content';
import { normalizedHashtags } from '@/lib/server/importer';
import { q } from '@/lib/server/db';
export const runtime='nodejs';
const schema=z.object({workspaceId:z.uuid(),contentId:z.uuid(),title:z.string().trim().min(1).max(180),
  caption:z.string().trim().min(1).max(10000),hashtags:z.string().max(5000).default('')});
// GET: immutable revision history for a content item.
export async function GET(request:Request) {
  try {
    const user=await requireUser();
    const url=new URL(request.url);
    const workspaceId=url.searchParams.get('workspaceId'),contentId=url.searchParams.get('contentId');
    if(!workspaceId||!contentId) throw new Error('INVALID_INPUT');
    await requirePermission(user.id,workspaceId,'content.read');
    const rows=(await q(`SELECT id,rev_no,title,caption,hashtags,payload_digest,source_provenance,created_at
      FROM content_revisions WHERE workspace_id=$1 AND content_id=$2 ORDER BY rev_no DESC`,[workspaceId,contentId])).rows;
    return Response.json({revisions:rows},{headers:{'Cache-Control':'no-store'}});
  } catch(e) {return responseError(e);}
}
// POST: create a new immutable revision (an explicit editorial save).
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());if(!parsed.success) throw new Error('INVALID_INPUT');
    const d=parsed.data;await requirePermission(user.id,d.workspaceId,'content.update');
    const {id,revNo}=await createRevision({workspaceId:d.workspaceId,contentId:d.contentId,actorId:user.id,
      title:d.title,caption:d.caption,hashtags:normalizedHashtags(d.hashtags)});
    return Response.json({id,revNo},{status:201});
  } catch(e) {return responseError(e);}
}
