import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { logEvent, q } from '@/lib/server/db';
export const runtime='nodejs';
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const data=z.object({workspaceId:z.uuid(),contentId:z.uuid()}).parse(await request.json());
    await requirePermission(user.id,data.workspaceId,'review.decide');
    const result=await q(`UPDATE content SET status='approved',updated_at=now()
      WHERE id=$1 AND workspace_id=$2 AND status='draft' RETURNING id`,[data.contentId,data.workspaceId]);
    if (!result.rowCount) throw new Error('INVALID_INPUT');
    await logEvent(data.workspaceId,'review.approved','Approved for scheduling',data.contentId);
    return Response.json({ok:true});
  } catch(e) {return responseError(e);}
}
