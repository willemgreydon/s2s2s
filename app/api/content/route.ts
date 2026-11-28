import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { createContent } from '@/lib/server/content';
import { normalizedHashtags } from '@/lib/server/importer';
export const runtime='nodejs';
const schema=z.object({workspaceId:z.uuid(),title:z.string().trim().min(1).max(180),
  caption:z.string().trim().min(1).max(10000),hashtags:z.string().max(5000).default(''),
  campaignId:z.uuid().optional()});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());
    if(!parsed.success) throw new Error('INVALID_INPUT');
    const data=parsed.data; await requirePermission(user.id,data.workspaceId,'content.create');
    const {id}=await createContent({workspaceId:data.workspaceId,actorId:user.id,title:data.title,
      caption:data.caption,hashtags:normalizedHashtags(data.hashtags),campaignId:data.campaignId??null});
    return Response.json({id,status:'draft'},{status:201});
  } catch(e) {return responseError(e);}
}
