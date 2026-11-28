import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { recordDecision, revokeApproval } from '@/lib/server/content';
export const runtime='nodejs';
// Record a durable editorial decision, or revoke a prior approval. Both require
// review.decide. Decisions are append-only; revocation is an explicit lifecycle op.
const decide=z.object({workspaceId:z.uuid(),reviewRequestId:z.uuid(),
  decision:z.enum(['APPROVED','CHANGES_REQUESTED','REJECTED']),reason:z.string().max(2000).optional()});
const revoke=z.object({workspaceId:z.uuid(),approvalId:z.uuid(),action:z.literal('revoke')});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const body=await request.json();
    const r=revoke.safeParse(body);
    if(r.success) {
      await requirePermission(user.id,r.data.workspaceId,'review.decide');
      await revokeApproval({workspaceId:r.data.workspaceId,approvalId:r.data.approvalId,actorId:user.id});
      return Response.json({ok:true,revoked:true});
    }
    const parsed=decide.safeParse(body);if(!parsed.success) throw new Error('INVALID_INPUT');
    const d=parsed.data;await requirePermission(user.id,d.workspaceId,'review.decide');
    const {id}=await recordDecision({workspaceId:d.workspaceId,reviewRequestId:d.reviewRequestId,
      decision:d.decision,actorId:user.id,reason:d.reason??null});
    return Response.json({id,decision:d.decision},{status:201});
  } catch(e) {return responseError(e);}
}
