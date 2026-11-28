import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { approveCurrentRevision } from '@/lib/server/content';
export const runtime='nodejs';
// Single-owner convenience: approve the content's CURRENT revision for the
// currently connected publishable accounts (durable, revision-bound approval —
// not a generic flag). A later edit creates a new revision that this approval
// does NOT cover, and a newly connected account is not in its scope.
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const data=z.object({workspaceId:z.uuid(),contentId:z.uuid()}).parse(await request.json());
    await requirePermission(user.id,data.workspaceId,'review.decide');
    const {approvalId,accountIds}=await approveCurrentRevision({workspaceId:data.workspaceId,contentId:data.contentId,actorId:user.id});
    return Response.json({ok:true,approvalId,approvedAccounts:accountIds.length});
  } catch(e) {return responseError(e);}
}
