import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { q, logEvent } from '@/lib/server/db';
export const runtime='nodejs';
export async function DELETE(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const data=z.object({workspaceId:z.uuid(),accountId:z.uuid()}).parse(await request.json());
    await requirePermission(user.id,data.workspaceId,'channels.manage');
    // Pending jobs are canceled first; published receipts remain for audit by default.
    await q(`UPDATE publication_targets SET status='canceled' WHERE workspace_id=$1 AND account_id=$2
      AND status='scheduled'`,[data.workspaceId,data.accountId]);
    const changed=await q('UPDATE accounts SET status=\'disconnected\',encrypted_token=$3 WHERE id=$1 AND workspace_id=$2',
      [data.accountId,data.workspaceId,'revoked']);
    if(!changed.rowCount) throw new Error('NOT_FOUND');
    await logEvent(data.workspaceId,'channel.disconnected','Account disconnected and local credential destroyed',data.accountId);
    return Response.json({ok:true});
  }catch(e){return responseError(e);}
}
