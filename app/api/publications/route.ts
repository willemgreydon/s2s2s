import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { scheduleApprovedPublication } from '@/lib/server/content';
export const runtime='nodejs';
const schema=z.object({workspaceId:z.uuid(),contentId:z.uuid(),accountIds:z.array(z.uuid()).min(1).max(12),
  scheduledAt:z.iso.datetime({offset:true}),idempotencyKey:z.string().min(8).max(200)});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());if(!parsed.success) throw new Error('INVALID_INPUT');
    const data=parsed.data;await requirePermission(user.id,data.workspaceId,'publications.schedule');
    const accessible=!!process.env.PUBLIC_MEDIA_BASE_URL?.startsWith('https://');
    const {ids}=await scheduleApprovedPublication({workspaceId:data.workspaceId,contentId:data.contentId,
      accountIds:data.accountIds,scheduledAt:data.scheduledAt,idempotencyKey:data.idempotencyKey,
      actorId:user.id,mediaAccessible:accessible});
    return Response.json({ids,status:'scheduled'},{status:202});
  } catch(e) {return responseError(e);}
}
