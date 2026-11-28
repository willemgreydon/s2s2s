import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { submitReview } from '@/lib/server/content';
export const runtime='nodejs';
// Explicit review-request submission (the REVIEWER-workflow counterpart to the
// single-owner /api/content/approve convenience). Binds an exact revision,
// optional variant and destination account scope.
const schema=z.object({workspaceId:z.uuid(),contentId:z.uuid(),revisionId:z.uuid(),
  variantId:z.uuid().optional(),accountIds:z.array(z.uuid()).max(12).default([]),notes:z.string().max(2000).optional()});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());if(!parsed.success) throw new Error('INVALID_INPUT');
    const d=parsed.data;await requirePermission(user.id,d.workspaceId,'content.update');
    const {id}=await submitReview({workspaceId:d.workspaceId,contentId:d.contentId,revisionId:d.revisionId,
      variantId:d.variantId??null,destinationAccountIds:d.accountIds,actorId:user.id,notes:d.notes??null});
    return Response.json({id,status:'PENDING'},{status:201});
  } catch(e) {return responseError(e);}
}
