import { assertSameOrigin, endSession, responseError, requireUser } from '@/lib/server/auth';
export const runtime='nodejs';
export async function POST() {
  try {await assertSameOrigin();await requireUser();await endSession();return Response.json({ok:true});}
  catch(e) {return responseError(e);}
}
