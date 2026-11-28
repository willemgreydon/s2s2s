import { requireUser } from '@/lib/server/auth';
import { logEvent, q } from '@/lib/server/db';
import { encrypt, sha256 } from '@/lib/server/security';
export const runtime='nodejs';
type OAuthState={provider:string;user_id:string;workspace_id:string};
async function jsonOrThrow(response:Response,place:string) {
  const body=await response.json().catch(()=>({}));
  if (!response.ok || body.error) throw new Error(`${place}: ${body.error?.message || response.status}`);
  return body;
}
async function saveAccount(workspaceId:string,provider:string,externalId:string,name:string,token:string,expiry?:number) {
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,expires_at,status)
    VALUES($1,$2,$3,$4,$5,$6,$7,'connected')
    ON CONFLICT(workspace_id,provider,provider_account_id)
    DO UPDATE SET display_name=EXCLUDED.display_name,encrypted_token=EXCLUDED.encrypted_token,
      expires_at=EXCLUDED.expires_at,status='connected'`,
    [crypto.randomUUID(),workspaceId,provider,externalId,name,encrypt(token),expiry?new Date(Date.now()+expiry*1000):null]);
  await logEvent(workspaceId,'channel.connected',`${provider}: ${name}`);
}
export async function GET(request:Request) {
  const base=process.env.APP_URL||'http://localhost:3000';
  const url=new URL(request.url);
  const state=url.searchParams.get('state')||'';
  const code=url.searchParams.get('code');
  const user=await requireUser().catch(()=>null);
  if(!user) return Response.redirect(`${base}/login`,302);
  try {
    if(!/^[a-f0-9]{64}$/.test(state) || !code || url.searchParams.get('error')) throw new Error('OAuth was declined or state missing');
    const pending=await q<OAuthState>(`DELETE FROM oauth_states
      WHERE state_hash=$1 AND expires_at>now() AND user_id=$2 RETURNING provider,user_id,workspace_id`,
      [sha256(state),user.id]);
    const entry=pending.rows[0];if(!entry) throw new Error('OAuth state expired or already used');
    const redirectUri=`${base}/api/oauth/callback`;
    if(entry.provider==='linkedin') {
      const token=await jsonOrThrow(await fetch('https://www.linkedin.com/oauth/v2/accessToken',{
        method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
          grant_type:'authorization_code',code,client_id:process.env.LINKEDIN_CLIENT_ID||'',
          client_secret:process.env.LINKEDIN_CLIENT_SECRET||'',redirect_uri:redirectUri})
      }),'LinkedIn token');
      const profile=await jsonOrThrow(await fetch('https://api.linkedin.com/v2/userinfo',{
        headers:{Authorization:`Bearer ${token.access_token}`}}),'LinkedIn profile');
      if(typeof profile.sub!=='string') throw new Error('LinkedIn identity missing');
      await saveAccount(entry.workspace_id,'linkedin',`urn:li:person:${profile.sub}`,
        profile.name || profile.given_name || 'LinkedIn member',token.access_token,token.expires_in);
    } else if(entry.provider==='meta') {
      const graph=`https://graph.facebook.com/${process.env.META_GRAPH_VERSION||'v27.0'}`;
      const tokenParams=new URLSearchParams({client_id:process.env.META_CLIENT_ID||'',
        client_secret:process.env.META_CLIENT_SECRET||'',redirect_uri:redirectUri,code});
      const token=await jsonOrThrow(await fetch(`${graph}/oauth/access_token?${tokenParams}`),'Meta token');
      const extended=await jsonOrThrow(await fetch(`${graph}/oauth/access_token?`+new URLSearchParams({
        grant_type:'fb_exchange_token',client_id:process.env.META_CLIENT_ID||'',
        client_secret:process.env.META_CLIENT_SECRET||'',fb_exchange_token:token.access_token
      })),'Meta extended token');
      const pages=await jsonOrThrow(await fetch(`${graph}/me/accounts?`+new URLSearchParams({
        fields:'id,name,access_token,instagram_business_account{id,username}',limit:'100',access_token:extended.access_token
      })),'Meta Pages');
      if(!Array.isArray(pages.data) || !pages.data.length) throw new Error('No authorized Facebook Pages found');
      for(const page of pages.data) {
        if(!page.id || !page.access_token) continue;
        await saveAccount(entry.workspace_id,'facebook',page.id,page.name||`Page ${page.id}`,page.access_token);
        if(page.instagram_business_account?.id) await saveAccount(entry.workspace_id,'instagram',
          page.instagram_business_account.id,page.instagram_business_account.username||`IG ${page.instagram_business_account.id}`,
          page.access_token);
      }
    }
    return Response.redirect(`${base}/app?view=channels&connected=1`,302);
  }catch(e) {
    console.error('OAuth connection error',e instanceof Error?e.message:e);
    return Response.redirect(`${base}/app?view=channels&error=connection_failed`,302);
  }
}
