import { assertSameOrigin, endSession, responseError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/db';
export const runtime='nodejs';
export async function POST() {
  try {
    await assertSameOrigin();
    const user=await requireUser();
    await endSession();
    await audit({type:'session.revoked',actorId:user.id,outcome:'logout'});
    return Response.json({ok:true});
  } catch(e) {return responseError(e);}
}
