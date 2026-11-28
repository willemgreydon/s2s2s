import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { cancelPublication } from '@/lib/server/content';
export const runtime='nodejs';
const schema=z.object({workspaceId:z.uuid(),targetId:z.uuid()});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());if(!parsed.success) throw new Error('INVALID_INPUT');
    await requirePermission(user.id,parsed.data.workspaceId,'publications.cancel');
    const {status}=await cancelPublication({workspaceId:parsed.data.workspaceId,targetId:parsed.data.targetId,actorId:user.id});
    return Response.json({status});
  } catch(e) {return responseError(e);}
}
