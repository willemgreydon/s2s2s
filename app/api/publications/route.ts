import { z } from 'zod';
import { assertSameOrigin, requirePermission, requireUser, responseError } from '@/lib/server/auth';
import { q, logEvent } from '@/lib/server/db';
import { PUBLISHABLE } from '@/lib/shared/providers';
import { validatePublishTarget } from '@/lib/shared/capabilities';
export const runtime='nodejs';
const schema=z.object({workspaceId:z.uuid(),contentId:z.uuid(),accountIds:z.array(z.uuid()).min(1).max(12),
  scheduledAt:z.iso.datetime({offset:true}),idempotencyKey:z.string().min(8).max(200)});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();const user=await requireUser();
    const parsed=schema.safeParse(await request.json());if(!parsed.success) throw new Error('INVALID_INPUT');
    const data=parsed.data;await requirePermission(user.id,data.workspaceId,'publications.schedule');
    const content=(await q<{status:string;caption:string;hashtags:string[]}>('SELECT status,caption,hashtags FROM content WHERE id=$1 AND workspace_id=$2',
      [data.contentId,data.workspaceId])).rows[0];
    if(!content || !['approved','scheduled'].includes(content.status)) throw new Error('INVALID_INPUT');
    if(new Date(data.scheduledAt).getTime()<Date.now()+10000) throw new Error('INVALID_INPUT');
    const uniqueAccounts=[...new Set(data.accountIds)];
    const accounts=(await q<{id:string;provider:string}>(`SELECT id,provider FROM accounts
      WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND status='connected'`,[data.workspaceId,uniqueAccounts])).rows;
    if(accounts.length!==uniqueAccounts.length || accounts.some(a=>!PUBLISHABLE.has(a.provider))) throw new Error('INVALID_INPUT');
    const assets=(await q<{mime_type:string}>('SELECT mime_type FROM assets WHERE content_id=$1',[data.contentId])).rows;
    const accessible=!!process.env.PUBLIC_MEDIA_BASE_URL?.startsWith('https://');
    for(const a of accounts) {
      const validation=validatePublishTarget(a.provider,content.caption,content.hashtags,
        assets.map(x=>x.mime_type),accessible);
      if(validation)return Response.json({error:`${a.provider}: ${validation}`},{status:422});
    }
    const ids:string[]=[];
    for (const account of accounts) {
      const id=crypto.randomUUID();
      const result=await q<{id:string}>(`INSERT INTO publication_targets
        (id,workspace_id,content_id,account_id,scheduled_at,idempotency_key)
        VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT (workspace_id,idempotency_key) DO NOTHING
        RETURNING id`,[id,data.workspaceId,data.contentId,account.id,data.scheduledAt,`${data.idempotencyKey}:${account.id}`]);
      if(result.rows[0]) ids.push(result.rows[0].id);
      else {
        const existing=(await q<{id:string;content_id:string;account_id:string;scheduled_at:string}>(
          'SELECT id,content_id,account_id,scheduled_at FROM publication_targets WHERE workspace_id=$1 AND idempotency_key=$2',
          [data.workspaceId,`${data.idempotencyKey}:${account.id}`])).rows[0];
        if(!existing || existing.content_id!==data.contentId || existing.account_id!==account.id ||
          new Date(existing.scheduled_at).getTime()!==new Date(data.scheduledAt).getTime())
          return Response.json({error:'Idempotency key already used for different parameters'},{status:409});
        ids.push(existing.id);
      }
    }
    await q(`UPDATE content SET status='scheduled',updated_at=now() WHERE id=$1 AND workspace_id=$2`,
      [data.contentId,data.workspaceId]);
    await logEvent(data.workspaceId,'publication.scheduled',`Scheduled ${ids.length} target(s) for ${data.scheduledAt}`,data.contentId);
    return Response.json({ids,status:'scheduled'},{status:202});
  } catch(e) {return responseError(e);}
}
