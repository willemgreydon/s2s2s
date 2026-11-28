import { randomBytes } from 'node:crypto';
import { requireUser, requirePermission } from '@/lib/server/auth';
import { q } from '@/lib/server/db';
import { sha256 } from '@/lib/server/security';
export const runtime='nodejs';
export async function GET(request:Request) {
  const origin=process.env.APP_URL||'http://localhost:3000';
  const params=new URL(request.url).searchParams;
  const provider=params.get('provider');const workspaceId=params.get('workspaceId')||'';
  const user=await requireUser().catch(()=>null);
  if (!user) return Response.redirect(`${origin}/login`,302);
  if(!['meta','linkedin'].includes(provider||'') || !await assertAccess(user.id,workspaceId))
    return Response.redirect(`${origin}/app?error=invalid_connection_request`,302);
  const callback=`${origin}/api/oauth/callback`;
  const state=randomBytes(32).toString('hex');
  await q(`INSERT INTO oauth_states(state_hash,provider,user_id,workspace_id,expires_at)
    VALUES($1,$2,$3,$4,now()+interval '10 minutes')`,[sha256(state),provider,user.id,workspaceId]);
  let url:URL;
  if(provider==='meta') {
    if(!process.env.META_CLIENT_ID || !process.env.META_CLIENT_SECRET)
      return Response.redirect(`${origin}/app?error=configure_meta_credentials`,302);
    url=new URL('https://www.facebook.com/'+(process.env.META_GRAPH_VERSION||'v27.0')+'/dialog/oauth');
    url.search=new URLSearchParams({client_id:process.env.META_CLIENT_ID,redirect_uri:callback,
      scope:'pages_show_list,pages_manage_posts,pages_read_engagement,instagram_basic,instagram_content_publish',
      response_type:'code',state}).toString();
  } else {
    if(!process.env.LINKEDIN_CLIENT_ID || !process.env.LINKEDIN_CLIENT_SECRET)
      return Response.redirect(`${origin}/app?error=configure_linkedin_credentials`,302);
    url=new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.search=new URLSearchParams({client_id:process.env.LINKEDIN_CLIENT_ID,redirect_uri:callback,
      scope:'openid profile w_member_social',response_type:'code',state}).toString();
  }
  return Response.redirect(url,302);
}
async function assertAccess(userId:string,workspaceId:string) {
  if(!/^[0-9a-f-]{36}$/i.test(workspaceId)) return false;
  // Connecting a provider account is channel management, not mere membership.
  return await requirePermission(userId,workspaceId,'channels.manage').then(()=>true,()=>false);
}
