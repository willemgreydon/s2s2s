import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { q, logEvent } from '@/lib/server/db';
export const runtime='nodejs';
const create=z.object({workspaceId:z.uuid(),title:z.string().trim().min(1).max(180),
  description:z.string().max(2000).default(''),objective:z.string().max(500).optional(),
  startsAt:z.iso.datetime({offset:true}).optional(),endsAt:z.iso.datetime({offset:true}).optional()});
export async function GET(request:Request) {
  try {
    const user=await requireUser();
    const workspaceId=new URL(request.url).searchParams.get('workspaceId');
    if(!workspaceId) throw new Error('INVALID_INPUT');
    await requirePermission(user.id,workspaceId,'content.read');
    const rows=(await q(`SELECT id,title,description,objective,status,starts_at,ends_at,created_at,archived_at
      FROM campaigns WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 200`,[workspaceId])).rows;
    return Response.json({campaigns:rows},{headers:{'Cache-Control':'no-store'}});
  } catch(e) {return responseError(e);}
}
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=create.safeParse(await request.json());if(!parsed.success) throw new Error('INVALID_INPUT');
    const d=parsed.data;await requirePermission(user.id,d.workspaceId,'content.create');
    const id=crypto.randomUUID();
    await q(`INSERT INTO campaigns(id,workspace_id,title,description,objective,starts_at,ends_at,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id,d.workspaceId,d.title,d.description,d.objective??null,d.startsAt??null,d.endsAt??null,user.id]);
    await logEvent(d.workspaceId,'campaign.created',`Created campaign: ${d.title}`,id);
    return Response.json({id,status:'DRAFT'},{status:201});
  } catch(e) {return responseError(e);}
}
