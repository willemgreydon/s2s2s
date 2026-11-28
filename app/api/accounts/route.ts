import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { disconnectAccount, ConnectionError } from '@/lib/server/connections';
export const runtime='nodejs';
export async function DELETE(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const data=z.object({workspaceId:z.uuid(),accountId:z.uuid()}).parse(await request.json());
    await requirePermission(user.id,data.workspaceId,'channels.manage');
    // Local disconnect: cancels pending jobs, destroys the local credential,
    // invalidates capability evidence; published receipts are preserved for audit.
    await disconnectAccount(data.workspaceId,user.id,data.accountId);
    return Response.json({ok:true});
  }catch(e){
    if(e instanceof ConnectionError) return Response.json({error:e.message},{status:e.message==='NOT_FOUND'?404:400});
    return responseError(e);
  }
}
