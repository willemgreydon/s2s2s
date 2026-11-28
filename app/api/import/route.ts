import { assertSameOrigin, requireUser, responseError } from '@/lib/server/auth';
import { importFolders } from '@/lib/server/importer';
export const runtime='nodejs';
export async function POST() {
  try {await assertSameOrigin();await requireUser();return Response.json({results:await importFolders()});}
  catch(e) {return responseError(e);}
}
