import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError, removeMember, setMemberRole } from '@/lib/server/auth';
import { audit, q } from '@/lib/server/db';
import { ROLES } from '@/lib/shared/permissions';
export const runtime='nodejs';

const roleSchema=z.enum(ROLES);

// Add an existing user to a workspace. Brand-new accounts are provisioned
// out-of-band by the admin CLI (scripts/admin.ts), never by self-registration.
export async function POST(request:Request) {
  try {
    await assertSameOrigin(); const actor=await requireUser();
    const data=z.object({workspaceId:z.uuid(),email:z.email(),role:roleSchema}).parse(await request.json());
    await requirePermission(actor.id,data.workspaceId,'members.manage');
    const target=(await q<{id:string}>('SELECT id FROM users WHERE email=$1',[data.email.toLowerCase()])).rows[0];
    if(!target) throw new Error('NOT_FOUND');
    const r=await q(`INSERT INTO memberships(user_id,workspace_id,role) VALUES($1,$2,$3)
      ON CONFLICT (user_id,workspace_id) DO NOTHING`,[target.id,data.workspaceId,data.role]);
    if(!r.rowCount) throw new Error('INVALID_INPUT'); // already a member
    await audit({type:'membership.added',actorId:actor.id,workspaceId:data.workspaceId,subjectId:target.id,outcome:data.role});
    return Response.json({ok:true},{status:201});
  } catch(e){return responseError(e);}
}

export async function PATCH(request:Request) {
  try {
    await assertSameOrigin(); const actor=await requireUser();
    const data=z.object({workspaceId:z.uuid(),userId:z.uuid(),role:roleSchema}).parse(await request.json());
    await requirePermission(actor.id,data.workspaceId,'members.manage');
    await setMemberRole(data.workspaceId,data.userId,data.role);
    await audit({type:'role.changed',actorId:actor.id,workspaceId:data.workspaceId,subjectId:data.userId,outcome:data.role});
    return Response.json({ok:true});
  } catch(e){return responseError(e);}
}

export async function DELETE(request:Request) {
  try {
    await assertSameOrigin(); const actor=await requireUser();
    const data=z.object({workspaceId:z.uuid(),userId:z.uuid()}).parse(await request.json());
    await requirePermission(actor.id,data.workspaceId,'members.manage');
    await removeMember(data.workspaceId,data.userId);
    await audit({type:'membership.removed',actorId:actor.id,workspaceId:data.workspaceId,subjectId:data.userId});
    return Response.json({ok:true});
  } catch(e){return responseError(e);}
}
