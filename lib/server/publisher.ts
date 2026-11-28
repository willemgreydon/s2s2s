import { readFile } from 'node:fs/promises';
import { q, logEvent } from './db';
import { decrypt, signPublicAsset } from './security';
import { assertPublishingEnabled } from './env';
import { composeCaption } from '../shared/providers';

type Target={id:string;workspace_id:string;content_id:string;revision_id:string;provider:string;
  provider_account_id:string;encrypted_token:string;expires_at:string|null;
  caption:string;hashtags:string[];status:string};
type Asset={id:string;storage_path:string;mime_type:string;name:string;pinned_digest:string|null;content_digest:string|null};
export type Receipt={remoteId:string};
export class ProviderError extends Error { constructor(message:string, public reauth=false) {super(message);} }
async function parseGraph(response:Response) {
  const data=await response.json().catch(()=>({}));
  if (!response.ok || data.error) {
    const message=(data.error?.message || `Meta HTTP ${response.status}`).toString().slice(0,500);
    throw new ProviderError(message, response.status===401 || data.error?.code===190);
  }
  return data as Record<string,unknown>;
}
async function publishFacebook(target:Target, assets:Asset[], token:string):Promise<Receipt> {
  const version=process.env.META_GRAPH_VERSION || 'v27.0';
  const base=`https://graph.facebook.com/${version}/${encodeURIComponent(target.provider_account_id)}`;
  const caption=composeCaption(target.caption,target.hashtags);
  if (assets.length>1) throw new ProviderError('Facebook adapter supports at most one image');
  if (!assets.length) {
    const body=new URLSearchParams({message:caption,access_token:token});
    const json=await parseGraph(await fetch(`${base}/feed`,{method:'POST',body,signal:AbortSignal.timeout(30000)}));
    if (typeof json.id!=='string') throw new ProviderError('Meta gave no post ID; reconciliation required');
    return {remoteId:json.id};
  }
  if (!['image/jpeg','image/png'].includes(assets[0].mime_type)) throw new ProviderError('Facebook image must be JPEG or PNG');
  const form=new FormData();
  const bytes=await readFile(assets[0].storage_path);
  form.set('source',new Blob([new Uint8Array(bytes)],{type:assets[0].mime_type}),assets[0].name);
  form.set('caption',caption);
  form.set('access_token',token);
  const json=await parseGraph(await fetch(`${base}/photos`,{method:'POST',body:form,signal:AbortSignal.timeout(60000)}));
  if (typeof json.post_id!=='string' && typeof json.id!=='string') throw new ProviderError('No Facebook receipt; reconcile manually');
  return {remoteId:String(json.post_id || json.id)};
}
async function publishLinkedIn(target:Target,assets:Asset[],token:string):Promise<Receipt> {
  if (assets.length) throw new ProviderError('LinkedIn media requires an upload workflow; text-only supported');
  const author=target.provider_account_id.startsWith('urn:')?target.provider_account_id:`urn:li:person:${target.provider_account_id}`;
  const response=await fetch('https://api.linkedin.com/rest/posts',{
    method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',
      'LinkedIn-Version':process.env.LINKEDIN_VERSION||'202609','X-Restli-Protocol-Version':'2.0.0'},
    body:JSON.stringify({author,commentary:composeCaption(target.caption,target.hashtags),visibility:'PUBLIC',
      distribution:{feedDistribution:'MAIN_FEED',targetEntities:[],thirdPartyDistributionChannels:[]},lifecycleState:'PUBLISHED',isReshareDisabledByAuthor:false}),
    signal:AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new ProviderError(`LinkedIn HTTP ${response.status}: ${(await response.text()).slice(0,350)}`,response.status===401);
  const id=response.headers.get('x-restli-id');
  if (!id) throw new ProviderError('LinkedIn returned no X-RestLi-Id; manual reconciliation required');
  return {remoteId:id};
}
async function publishInstagram(target:Target,assets:Asset[],token:string):Promise<Receipt> {
  if (assets.length!==1 || !['image/jpeg','image/png'].includes(assets[0].mime_type))
    throw new ProviderError('Instagram adapter requires exactly one JPEG/PNG image');
  const publicBase=process.env.PUBLIC_MEDIA_BASE_URL;
  if (!publicBase || !publicBase.startsWith('https://'))
    throw new ProviderError('Instagram requires PUBLIC_MEDIA_BASE_URL at a publicly reachable HTTPS domain');
  const expires=Math.floor(Date.now()/1000)+3600;
  const asset=assets[0];
  const imageUrl=`${publicBase.replace(/\/$/,'')}/api/public/assets/${asset.id}?expires=${expires}&signature=${signPublicAsset(asset.id,expires)}`;
  const version=process.env.META_GRAPH_VERSION || 'v27.0';
  const base=`https://graph.facebook.com/${version}`;
  const form=new URLSearchParams({image_url:imageUrl,caption:composeCaption(target.caption,target.hashtags),access_token:token});
  const created=await parseGraph(await fetch(`${base}/${encodeURIComponent(target.provider_account_id)}/media`,
    {method:'POST',body:form,signal:AbortSignal.timeout(30000)}));
  const containerId=created.id;
  if (typeof containerId!=='string') throw new ProviderError('Instagram did not return media container ID');
  let ready=false;
  for (let attempt=0;attempt<12;attempt++) {
    await new Promise(r=>setTimeout(r,3000));
    const query=new URLSearchParams({fields:'status_code',access_token:token});
    const status=await parseGraph(await fetch(`${base}/${encodeURIComponent(containerId)}?${query}`,
      {signal:AbortSignal.timeout(15000)}));
    if (status.status_code==='FINISHED') {ready=true;break;}
    if (status.status_code==='ERROR' || status.status_code==='EXPIRED')
      throw new ProviderError(`Instagram media processing: ${status.status_code}`);
  }
  if (!ready) throw new ProviderError(`Container ${containerId} not ready. Manual reconciliation before retry.`);
  const result=await parseGraph(await fetch(`${base}/${encodeURIComponent(target.provider_account_id)}/media_publish`,{
    method:'POST',body:new URLSearchParams({creation_id:containerId,access_token:token}),signal:AbortSignal.timeout(30000)
  }));
  if (typeof result.id!=='string') throw new ProviderError('Instagram provided no publication ID; reconcile manually');
  return {remoteId:result.id};
}
export async function executePublication(targetId:string) {
  // Fail-closed gate: refuse before any DB read, token decrypt or provider call.
  assertPublishingEnabled();
  // Resolve the DETERMINISTIC, approval-bound artifact: payload from the pinned
  // immutable variant (overrides) / revision snapshot — never live content
  // (INV-06). Assets are the revision's pinned, ordered references (INV-07).
  const targetRes=await q<Target>(`SELECT p.id,p.workspace_id,p.content_id,p.revision_id,a.provider,a.provider_account_id,a.encrypted_token,
    a.expires_at,COALESCE(v.caption_override,r.caption) AS caption,COALESCE(v.hashtags_override,r.hashtags) AS hashtags,p.status
    FROM publication_targets p
    JOIN accounts a ON a.id=p.account_id AND a.workspace_id=p.workspace_id
    JOIN content_revisions r ON r.id=p.revision_id AND r.workspace_id=p.workspace_id
    JOIN content_variants v ON v.id=p.variant_id AND v.workspace_id=p.workspace_id WHERE p.id=$1`,[targetId]);
  const target=targetRes.rows[0];
  if (!target || target.status!=='publishing') throw new Error('Publication not claimed');
  const assets=(await q<Asset>(`SELECT a.id,a.storage_path,a.mime_type,a.name,ra.digest AS pinned_digest,a.content_digest
    FROM revision_assets ra JOIN assets a ON a.id=ra.asset_id WHERE ra.revision_id=$1 ORDER BY ra.position`,[target.revision_id])).rows;
  try {
    // Fail-closed media integrity: refuse to publish an approved artifact whose
    // asset bytes no longer match what was pinned at revision time (INV-07).
    for (const a of assets)
      if (a.pinned_digest && a.content_digest && a.pinned_digest!==a.content_digest)
        throw new ProviderError(`Asset ${a.name} changed since approval; reconcile before publishing`);
    if (target.expires_at && new Date(target.expires_at).getTime()<=Date.now())
      throw new ProviderError('Connection token expired; reconnect account',true);
    const token=decrypt(target.encrypted_token);
    const result=target.provider==='facebook'?await publishFacebook(target,assets,token):
      target.provider==='instagram'?await publishInstagram(target,assets,token):
      target.provider==='linkedin'?await publishLinkedIn(target,assets,token):
      (()=>{throw new ProviderError('Provider not implemented')})();
    await q(`UPDATE publication_targets SET status='published',completed_at=now(),remote_id=$2,error_message=NULL WHERE id=$1`,
      [targetId,result.remoteId]);
    await logEvent(target.workspace_id,'publication.published',`${target.provider}: ${result.remoteId}`,targetId);
    const pending=await q(`SELECT 1 FROM publication_targets WHERE content_id=$1 AND status<>'published' LIMIT 1`,[target.content_id]);
    if (pending.rowCount===0) await q('UPDATE content SET status=\'published\' WHERE id=$1',[target.content_id]);
  } catch(e) {
    const err=e instanceof Error?e:new Error(String(e));
    const reauth=e instanceof ProviderError && e.reauth;
    // Any unknown network outcome might have published. Never automatically replay this job.
    const status=reauth?'needs_reauth': e instanceof ProviderError && /requires|supports|must be|not implemented/i.test(err.message)?'failed':'needs_reconcile';
    await q('UPDATE publication_targets SET status=$2,error_message=$3,completed_at=now() WHERE id=$1',
      [targetId,status,err.message.slice(0,700)]);
    await logEvent(target.workspace_id,'publication.failed',`${target.provider}: ${status}: ${err.message.slice(0,250)}`,targetId);
    if(reauth) await q('UPDATE accounts SET status=\'needs_reauth\' WHERE workspace_id=$1 AND provider=$2 AND provider_account_id=$3',
      [target.workspace_id,target.provider,target.provider_account_id]);
  }
}
