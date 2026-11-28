import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { logEvent, q } from '@/lib/server/db';
import { normalizedHashtags } from '@/lib/server/importer';
export const runtime='nodejs';
const schema=z.object({workspaceId:z.uuid(),title:z.string().trim().min(1).max(180),
  caption:z.string().trim().min(1).max(10000),hashtags:z.string().max(5000).default('')});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());
    if(!parsed.success) throw new Error('INVALID_INPUT');
    const data=parsed.data; await requirePermission(user.id,data.workspaceId,'content.create');
    const id=crypto.randomUUID();
    await q('INSERT INTO content(id,workspace_id,title,caption,hashtags) VALUES($1,$2,$3,$4,$5)',
      [id,data.workspaceId,data.title,data.caption,normalizedHashtags(data.hashtags)]);
    await logEvent(data.workspaceId,'content.created',`Created draft: ${data.title}`,id);
    return Response.json({id,status:'draft'},{status:201});
  } catch(e) {return responseError(e);}
}
