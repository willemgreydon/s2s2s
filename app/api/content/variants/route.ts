import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { createVariant } from '@/lib/server/content';
import { normalizedHashtags } from '@/lib/server/importer';
export const runtime='nodejs';
// Create an immutable channel variant pinned to a specific revision. Editing an
// approved variant means creating a new one (optionally chaining predecessorId);
// scheduled publications keep the old, pinned variant.
const schema=z.object({workspaceId:z.uuid(),revisionId:z.uuid(),provider:z.string().min(1).max(40),
  format:z.string().min(1).max(40).optional(),captionOverride:z.string().max(10000).optional(),
  hashtagsOverride:z.string().max(5000).optional(),linkUrl:z.url().optional(),predecessorId:z.uuid().optional()});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());if(!parsed.success) throw new Error('INVALID_INPUT');
    const d=parsed.data;await requirePermission(user.id,d.workspaceId,'content.update');
    const {id}=await createVariant({workspaceId:d.workspaceId,revisionId:d.revisionId,provider:d.provider,
      format:d.format,captionOverride:d.captionOverride??null,
      hashtagsOverride:d.hashtagsOverride!==undefined?normalizedHashtags(d.hashtagsOverride):null,
      linkUrl:d.linkUrl??null,predecessorId:d.predecessorId??null,actorId:user.id});
    return Response.json({id},{status:201});
  } catch(e) {return responseError(e);}
}
