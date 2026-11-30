'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownToLine, ArrowRight, CalendarDays, Check, CheckCircle2,
  ChevronLeft, ChevronRight, CircleAlert, Clock3, Code2, Command as CommandIcon, ExternalLink, FileText, FolderInput, GitBranch,
  LayoutDashboard, Library, LogOut, Menu, Plus, RadioTower, RefreshCw, Send, Settings2,
  ShieldCheck, X, Zap } from 'lucide-react';
import { CHANNELS,PUBLISHABLE,composeCaption } from '@/lib/shared/providers';
import { roleHas, type Permission, type Role } from '@/lib/shared/permissions';
import { ProviderIcon } from './ProviderIcon';
import { useModal } from './Floating';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { CommandPalette, type Command } from './CommandPalette';
import { SignalShape, shapeForKey, MotionPreference } from './brand/signal-engine';
import Atmosphere from './Atmosphere';

type Workspace={id:string;name:string;slug:string;role:string};
type Content={id:string;workspace_id:string;title:string;caption:string;hashtags:string[];status:string;source_path:string|null;created_at:string;
  current_revision_id?:string|null;current_rev_no?:number|null;current_revision_approved?:boolean};
type Account={id:string;workspace_id:string;provider:string;provider_account_id:string;display_name:string;status:string;expires_at:string|null};
type Publication={id:string;workspace_id:string;content_id:string;account_id:string;status:string;scheduled_at:string;completed_at:string|null;remote_id:string|null;error_message:string|null;provider:string;account_name:string;title:string;
  failure_code?:string|null;attempt_count?:number|null;next_attempt_at?:string|null;cancel_requested_at?:string|null;remote_url?:string|null;evidence_source?:string|null;confirmed_at?:string|null};
type Event={id:string;workspace_id:string;kind:string;detail:string;created_at:string};
type Asset={id:string;content_id:string;workspace_id:string;name:string;mime_type:string;bytes:number};
type Rendition={id:string;preset:string;result_object_id:string|null;width:number|null;height:number|null;format:string|null;job_status:string|null;job_stage:string|null};
type MediaObject={id:string;mime_type:string;media_kind:string;width:number|null;height:number|null;durationSeconds:number|null;byteSize:number;created_at:string;renditions:Rendition[]};
type State={user:{email:string};workspaces:Workspace[];contents:Content[];accounts:Account[];publications:Publication[];events:Event[];assets:Asset[]};
type View='overview'|'sources'|'studio'|'flow'|'calendar'|'channels'|'review'|'pulse'|'library'|'developer'|'settings';
const NAV:[View,string,React.ComponentType<{size?:number;strokeWidth?:number}>][]=[
  ['overview','Overview',LayoutDashboard],['sources','Sources',RadioTower],['studio','Studio',FileText],
  ['flow','Flow',GitBranch],['calendar','Calendar',CalendarDays],['channels','Channels',Send],
  ['review','Review',ShieldCheck],['pulse','Pulse',Activity],['library','Library',Library],
  ['developer','Developer',Code2],['settings','Settings',Settings2]
];
// Public, documented per-platform caption ceilings — used only to show an honest
// composer preview (truncation/over-limit), never to fabricate delivery outcomes.
const CHAR_LIMITS:Record<string,number>={facebook:63206,instagram:2200,linkedin:3000,x:280,threads:500,tiktok:2200,youtube:5000,pinterest:500};
const df=(value:string|null|undefined)=>value?new Intl.DateTimeFormat('en-GB',{
  day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'—';
// Stage-specific, actionable guidance for an OAuth connection failure (M06.01 §04).
// Keyed by the `error` code the callback redirects with; unknown codes fall back to a
// humanized form of the code itself. No secret is ever surfaced — only the correlation ref.
const OAUTH_ERROR_GUIDANCE:Record<string,string>={
  invalid_connection_request:'The connection request was invalid. Open Channels and start again.',
  configure_meta_credentials:'Meta credentials are not configured on the server. Set META_CLIENT_ID, META_CLIENT_SECRET and the config ID.',
  configure_linkedin_credentials:'LinkedIn credentials are not configured on the server.',
  provider_access_review_required:'This provider needs Meta/LinkedIn App Review before it can be connected.',
  provider_not_implemented:'This provider has no authorization flow yet.',
  unknown_provider:'Unknown provider.',
  invalid_state:'The authorization link was invalid or expired. Start the connection again.',
  invalid_request:'The authorization response was incomplete. Start the connection again.',
  session_or_state_invalid:'Your session changed during authorization, or the link was already used. Sign in again, then reconnect in the SAME browser tab.',
  not_authorized:'You no longer have permission to manage channels in this workspace.',
  provider_declined:'Authorization was cancelled or denied at the Meta dialog.',
  token_exchange_failed:'Meta accepted the login but the server could not complete the token exchange. Verify the app secret and that the app is not restricted.',
  identity_lookup_failed:'Connected to Meta but could not read the authorizing identity. Try again.',
  asset_discovery_failed:'Meta authorized the app but the Page/Instagram asset could not be read — the permission may require App Review, or (while the app is in Development mode) the account needs a role on the app with the permission granted.',
  no_assets_shared:'No Facebook Page or Instagram account was shared during login. Re-run the connection and select the asset, or assign it to the app in Business settings, then try again.',
  persistence_failed:'The account was authorized but could not be saved. Try again; if it persists, contact support with the reference below.',
  connection_failed:'Connection failed. Please try again.',
};
type Card={id:string;title:string;sub:string;status:string};
const cardFromContent=(c:Content):Card=>({id:c.id,title:c.title,sub:c.source_path?'Imported source':'Manual draft',status:c.status});
const cardFromPub=(p:Publication):Card=>({id:p.id,title:p.title,sub:p.provider+' · '+p.account_name,status:p.status});
// Local-day key so calendar grouping matches the editorial timezone, not UTC.
const dayKeyOf=(iso:string)=>{const d=new Date(iso);return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;};
function Label({children}:{children:React.ReactNode}){return <div className="overline">{children}</div>}
function StatePill({value}:{value:string}){return <span className={'pill state-'+value}>{value.replaceAll('_',' ')}</span>}
function SignalArtwork({small=false}:{small?:boolean}){
  const curves=Array.from({length:9},(_,i)=>{
    const y=110+(i-4)*16;
    return `M 0 ${y} C 110 ${y}, 105 ${y-70+(i-4)*7}, 205 110 S 325 ${y+30-(i-4)*17}, 390 110 S 505 ${y-48+(i-4)*16}, 590 110 S 675 ${y+(i-4)*17}, 830 ${y+(i-4)*23}`;
  });
  return <svg className={'signal-art '+(small?'small':'')} viewBox="0 0 830 230" fill="none" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
    <defs><linearGradient id="signalLine" x1="0" x2="1"><stop stopColor="#677e35"/><stop offset=".49" stopColor="#d5fa79"/><stop offset="1" stopColor="#718838"/></linearGradient></defs>
    <g stroke="#30362e" strokeWidth=".7" opacity=".75">{Array.from({length:21},(_,i)=><path key={'v'+i} d={`M${i*42} 0V230`}/>)}
      {Array.from({length:7},(_,i)=><path key={'h'+i} d={`M0 ${i*38}H830`}/>)}</g>
    {curves.map((d,i)=><path key={i} d={d} stroke="url(#signalLine)" strokeWidth={i===4?2.1:1.3} opacity={.45+Math.abs(i-4)*.04}/>)}
    {[{x:205,text:'S1'},{x:390,text:'S2'},{x:590,text:'S3'}].map(n=><g key={n.text}>
      <circle cx={n.x} cy="110" r="45" fill="#101210" stroke="#d5fa79" strokeWidth="2.5"/>
      <text x={n.x} y="122" textAnchor="middle" fill="#d5fa79" fontFamily="Arial,sans-serif" fontWeight="700" fontSize="34">{n.text}</text>
    </g>)}
  </svg>;
}
function Chart({events}:{events:Event[]}){
  const today=new Date();
  const series=['signal.ingested','review.approved','publication.published'];
  const points=series.map(k=>Array.from({length:7},(_,i)=>{
    const d=new Date(today);d.setDate(d.getDate()-6+i);const key=d.toISOString().slice(0,10);
    return events.filter(e=>e.kind===k && new Date(e.created_at).toISOString().slice(0,10)===key).length;
  }));
  const max=Math.max(1,...points.flat());
  const colors=['#d5fa79','#8fa967','#91acbc'];
  const toPath=(vals:number[])=>vals.map((v,i)=>`${i?'L':'M'} ${35+i*105} ${187-v/max*143}`).join(' ');
  return <div className="chart-wrap"><svg viewBox="0 0 700 215" role="img" aria-label="Source, approved, and published events in the last seven days">
    {[45,95,145,190].map(y=><line key={y} x1="35" x2="675" y1={y} y2={y} stroke="#343c34" strokeWidth="1"/>)}
    {points.map((p,i)=><path key={i} d={toPath(p)} stroke={colors[i]} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round"/>)}
    {Array.from({length:7},(_,i)=><text key={i} x={35+i*105} y="210" fontSize="12" fill="#9da69b" textAnchor="middle">{new Intl.DateTimeFormat('en',{weekday:'short'}).format(new Date(today.getTime()-(6-i)*86400000))}</text>)}
  </svg><div className="chart-legend">{['Source','Synthesis','Social'].map((name,i)=><span key={name}><b style={{background:colors[i]}}/>{name}</span>)}</div></div>;
}
export default function Dashboard(){
  const [data,setData]=useState<State|null>(null),[workspaceId,setWorkspaceId]=useState(''),[view,setView]=useState<View>('overview');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[sidebarOpen,setSidebarOpen]=useState(false),[cmdOpen,setCmdOpen]=useState(false);
  const [newPost,setNewPost]=useState(false),[title,setTitle]=useState(''),[caption,setCaption]=useState(''),[hashtags,setHashtags]=useState('');
  const [scheduleId,setScheduleId]=useState<string|null>(null),[selectedAccounts,setSelectedAccounts]=useState<string[]>([]);
  const [scheduleTime,setScheduleTime]=useState('');
  const [selectTx,setSelectTx]=useState<string|null>(null),[discovered,setDiscovered]=useState<{externalId:string;provider:string;accountType:string;displayName:string;username:string|null}[]>([]),[picks,setPicks]=useState<string[]>([]);
  const [media,setMedia]=useState<MediaObject[]|null>(null),[mediaError,setMediaError]=useState(''),[uploading,setUploading]=useState(false);
  const [calOffset,setCalOffset]=useState(0),[calDay,setCalDay]=useState<string|null>(null);
  const [composerChannels,setComposerChannels]=useState<string[]>([]);
  const [composerPane,setComposerPane]=useState<'edit'|'preview'>('edit'); // mobile progressive disclosure
  const refresh=useCallback(async()=>{
    const res=await fetch('/api/state',{cache:'no-store'});
    if(res.status===401){window.location.href='/login';return;}
    if(!res.ok) throw new Error('Unable to load workspace data');
    const state=await res.json() as State;setData(state);
    setWorkspaceId(old=>old||state.workspaces[0]?.id||'');
  },[]);
  // Media is fetched per-workspace from /api/media (never from the global state
  // blob), so a workspace switch can never show stale foreign media.
  const loadMedia=useCallback(async(wsId:string)=>{
    if(!wsId)return;setMediaError('');
    try{const r=await fetch(`/api/media?workspaceId=${wsId}`,{cache:'no-store'});
      if(r.status===401){window.location.href='/login';return;}
      if(!r.ok)throw new Error('Unable to load media');
      const d=await r.json() as {objects:MediaObject[]};setMedia(d.objects);
    }catch(e){setMediaError(e instanceof Error?e.message:'Unable to load media');}
  },[]);
  // Load on entering the library (or switching workspace); clear immediately so a
  // switch never flashes the previous workspace's assets.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(()=>{if(view!=='library'||!workspaceId)return;setMedia(null);loadMedia(workspaceId);},[view,workspaceId,loadMedia]);
  // Poll ONLY while a rendition job is actually in flight — honest live status,
  // no fabricated progress. Stops as soon as nothing is pending.
  const pending=useMemo(()=>(media??[]).some(o=>o.renditions.some(r=>!r.result_object_id&&['queued','claimed','processing','retry_wait'].includes(r.job_status||''))),[media]);
  useEffect(()=>{if(view!=='library'||!pending||!workspaceId)return;
    const t=setInterval(()=>loadMedia(workspaceId),2500);return()=>clearInterval(t);},[view,pending,workspaceId,loadMedia]);
  useEffect(()=>{const initial=new URLSearchParams(window.location.search).get('view');
    // One-time mount sync from the URL (client-only, so it must live in an effect, not render).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if(initial && NAV.some(x=>x[0]===initial))setView(initial as View);
    const params=new URLSearchParams(window.location.search);
    const err=params.get('error');if(err){const ref=params.get('ref');setError((OAUTH_ERROR_GUIDANCE[err]??err.replaceAll('_',' '))+(ref?` (ref ${ref})`:''));}
    if(new URLSearchParams(window.location.search).get('connected'))setNotice('Connected accounts synchronized.');
    const sel=new URLSearchParams(window.location.search).get('select');
    if(sel){setSelectTx(sel);setView('channels');}
    refresh().catch(e=>setError(String(e)));},[refresh]);
  // Load the accounts an authorization discovered, for explicit selection (Phase 05).
  useEffect(()=>{if(!selectTx||!workspaceId)return;
    fetch(`/api/channels/discovered?workspaceId=${workspaceId}&transaction=${selectTx}`,{cache:'no-store'})
      .then(r=>r.ok?r.json():{discovered:[]}).then(d=>setDiscovered(d.discovered||[])).catch(()=>{});},[selectTx,workspaceId]);
  // Global command palette shortcut (Cmd/Ctrl+K). Toggles even from inside inputs.
  useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setCmdOpen(o=>!o);}};
    window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);},[]);
  const ws=data?.workspaces.find(w=>w.id===workspaceId);
  // Permission-aware UX only — the server re-checks every operation. Buttons the
  // current role cannot use are hidden to avoid dead-end 403s.
  const can=useCallback((p:Permission)=>!!ws?.role&&roleHas(ws.role as Role,p),[ws]);
  const contents=useMemo(()=>data?.contents.filter(c=>c.workspace_id===workspaceId)||[],[data,workspaceId]);
  const accounts=useMemo(()=>data?.accounts.filter(a=>a.workspace_id===workspaceId)||[],[data,workspaceId]);
  const publications=useMemo(()=>data?.publications.filter(p=>p.workspace_id===workspaceId)||[],[data,workspaceId]);
  const events=useMemo(()=>data?.events.filter(e=>e.workspace_id===workspaceId)||[],[data,workspaceId]);
  const assets=useMemo(()=>data?.assets.filter(a=>a.workspace_id===workspaceId)||[],[data,workspaceId]);
  const selectedContent=contents.find(c=>c.id===scheduleId);
  // Guard against silently discarding typed draft content (matches the confirm() pattern used for disconnect).
  const closeComposer=()=>{if((title||caption||hashtags)&&!confirm('Discard this draft? Your unsaved text will be lost.'))return;setNewPost(false);};
  // Production-quality dialog behaviour (focus trap/restore, Escape, scroll lock) for every overlay.
  const navRef=useModal(sidebarOpen,()=>setSidebarOpen(false));
  const composerRef=useModal(newPost,closeComposer);
  const scheduleRef=useModal(scheduleId!=null,()=>setScheduleId(null));
  async function mutate(path:string,body?:unknown,method='POST'){
    setBusy(true);setError('');setNotice('');
    try {
      const response=await fetch(path,{method,headers:{'Content-Type':'application/json'},
        ...(body!==undefined?{body:JSON.stringify(body)}:{})});
      const result=await response.json();
      if(!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      await refresh();return result;
    }catch(e){setError(e instanceof Error?e.message:'Operation failed');return null;}
    finally{setBusy(false);}
  }
  function changeView(next:View){setView(next);setSidebarOpen(false);setError('');}
  function openComposer(){
    // Default the preview to the workspace's connected publishable platforms, else the shipped three.
    const connected=[...new Set(accounts.filter(a=>a.status==='connected').map(a=>a.provider))].filter(p=>PUBLISHABLE.has(p));
    setComposerChannels(connected.length?connected:['facebook','instagram','linkedin']);
    setComposerPane('edit');setError('');setNotice('');setNewPost(true);setSidebarOpen(false);
  }
  async function createPost(e:React.FormEvent){e.preventDefault();if(!ws)return;
    const result=await mutate('/api/content',{workspaceId,title,caption,hashtags});
    if(result){setNewPost(false);setTitle('');setCaption('');setHashtags('');setNotice('Draft created. Review before scheduling.');setView('studio');}}
  async function importNow(){const result=await mutate('/api/import');if(result){
    const results=result.results as {outcome:string}[];
    setNotice(`Folder scan complete · ${results.filter(x=>x.outcome==='imported_draft'||x.outcome==='auto_scheduled').length} new drafts/jobs · ${results.filter(x=>x.outcome==='error').length} errors`);
  }}
  async function approve(contentId:string){if(!ws)return;
    if(await mutate('/api/content/approve',{workspaceId:ws.id,contentId}))setNotice('Content approved. Select channels and a publication time.');}
  async function schedule(e:React.FormEvent){e.preventDefault();if(!ws||!scheduleId||!scheduleTime)return;
    const when=new Date(scheduleTime);if(Number.isNaN(when.getTime())){setError('Choose a valid date and time');return;}
    const result=await mutate('/api/publications',{workspaceId:ws.id,contentId:scheduleId,
      accountIds:selectedAccounts,scheduledAt:when.toISOString(),idempotencyKey:crypto.randomUUID()});
    if(result){setScheduleId(null);setSelectedAccounts([]);setNotice(`Scheduled for ${df(when.toISOString())}.`);setView('calendar');}}
  async function disconnect(id:string){if(!ws)return;
    if(!confirm('Disconnect this account and cancel its pending scheduled jobs?'))return;
    if(await mutate('/api/accounts',{workspaceId:ws.id,accountId:id},'DELETE'))setNotice('Channel disconnected. Stored token destroyed.');}
  async function connectDiscovered(){if(!ws||!selectTx||!picks.length)return;
    if(await mutate('/api/channels/connect',{workspaceId:ws.id,transactionId:selectTx,selections:picks})){
      setSelectTx(null);setDiscovered([]);setPicks([]);setNotice('Selected accounts connected. Publishing capability stays unverified until confirmed.');}}
  async function uploadMedia(file:File){if(!ws||!can('content.create'))return;
    setUploading(true);setMediaError('');setNotice('');
    try{const r=await fetch(`/api/media?workspaceId=${ws.id}&filename=${encodeURIComponent(file.name)}`,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file});
      const result=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(result.error||`Upload failed (HTTP ${r.status})`);
      setNotice(result.deduped?`"${file.name}" matches existing bytes — reused verified object.`:`"${file.name}" uploaded and verified.`);
      await loadMedia(ws.id);
    }catch(e){setMediaError(e instanceof Error?e.message:'Upload failed');}
    finally{setUploading(false);}}
  async function requestRendition(objectId:string,preset:string){if(!ws)return;
    setMediaError('');
    try{const r=await fetch(`/api/media/${objectId}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId:ws.id,preset})});
      const result=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(result.error||`Rendition request failed (HTTP ${r.status})`);
      setNotice(`Requested ${preset} rendition. Processing status updates below.`);
      await loadMedia(ws.id);
    }catch(e){setMediaError(e instanceof Error?e.message:'Rendition request failed');}}
  if(!data)return <div className="loading-screen"><div className="brand-lg">s2s2s.</div><p>Loading signal intelligence…</p>{error&&<p role="alert">{error}</p>}</div>;
  const metrics:{signal:string;name:string;value:number;detail:string;to:View}[]=[{signal:'S₁',name:'Ingested',value:contents.length,detail:'Content records',to:'studio'},
    {signal:'S₂',name:'Transformed',value:contents.filter(c=>c.status!=='draft').length,detail:'Reviewed / scheduled',to:'review'},
    {signal:'S₃',name:'Published',value:publications.filter(p=>p.status==='published').length,detail:'Confirmed receipts',to:'pulse'}];
  // Operational cockpit data — every value derives from real state, never fabricated.
  const pipe=['scheduled','publishing','retry_wait','needs_reconcile','failed','published','blocked','cancelled','needs_reauth']
    .map(s=>({s,n:publications.filter(p=>p.status===s).length})).filter(x=>x.n>0);
  const drafts=contents.filter(c=>c.status==='draft');
  const liveChannels=accounts.filter(a=>a.status!=='disconnected');
  const execLog=publications.filter(p=>['publishing','published','failed','needs_reconcile','retry_wait'].includes(p.status)).slice(0,7);
  const approvedC=contents.filter(c=>c.status==='approved');
  const scheduledP=publications.filter(p=>['scheduled','publishing','retry_wait'].includes(p.status));
  const publishedP=publications.filter(p=>p.status==='published');
  const attentionP=publications.filter(p=>['failed','needs_reconcile','needs_reauth'].includes(p.status));
  const lanes:{key:string;title:string;to:View;cards:Card[];empty:string}[]=[
    {key:'draft',title:'Draft',to:'review',cards:drafts.map(cardFromContent),empty:'No drafts in progress.'},
    {key:'approved',title:'Approved',to:'studio',cards:approvedC.map(cardFromContent),empty:'Nothing approved yet.'},
    {key:'scheduled',title:'Scheduled',to:'calendar',cards:scheduledP.map(cardFromPub),empty:'No scheduled publications.'},
    {key:'delivered',title:'Delivered',to:'calendar',cards:[...attentionP,...publishedP].map(cardFromPub),empty:'No deliveries yet.'}];
  const failedP=publications.filter(p=>p.status==='failed');
  const reconcileP=publications.filter(p=>p.status==='needs_reconcile');
  const receipts=publications.filter(p=>p.confirmed_at).slice(0,8);
  const byChannel=liveChannels.map(a=>({a,n:publishedP.filter(p=>p.account_id===a.id).length})).filter(x=>x.n>0);
  const successRate=(publishedP.length+failedP.length)>0?Math.round(publishedP.length/(publishedP.length+failedP.length)*100):null;
  const calBase=new Date();calBase.setHours(0,0,0,0);calBase.setDate(1);calBase.setMonth(calBase.getMonth()+calOffset);
  const calYear=calBase.getFullYear(),calMonth=calBase.getMonth();
  const calFirstDow=(new Date(calYear,calMonth,1).getDay()+6)%7;
  const calDays=new Date(calYear,calMonth+1,0).getDate();
  const monthLabel=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric'}).format(calBase);
  const calList=calDay?publications.filter(p=>dayKeyOf(p.scheduled_at)===calDay):publications;
  // Onboarding readiness — every step's completion is derived from real workspace data.
  const onboard:{label:string;done:boolean;to:View}[]=[
    {label:'Connect channels',done:liveChannels.length>0,to:'channels'},
    {label:'Import or create content',done:contents.length>0,to:'studio'},
    {label:'Review content',done:contents.some(c=>c.status!=='draft'),to:'review'},
    {label:'Schedule publication',done:publications.length>0,to:'calendar'}];
  const setupDone=onboard.filter(s=>s.done).length;
  const nextStep=onboard.find(s=>!s.done);
  // Command palette actions — every entry performs a real operation the current role allows.
  const commands:Command[]=[
    ...NAV.map(([key,label,Icon])=>({id:'nav-'+key,group:'Navigate',label,keywords:'go to view '+key,icon:<Icon size={16} strokeWidth={1.8}/>,run:()=>changeView(key)})),
    ...(can('content.create')?[
      {id:'act-new',group:'Actions',label:'Create new signal',hint:'Compose',keywords:'draft post compose write new',icon:<Plus size={16}/>,run:openComposer},
      {id:'act-import',group:'Actions',label:'Import content folders',keywords:'ingest source folder scan',icon:<FolderInput size={16}/>,run:()=>{changeView('sources');importNow();}},
    ]:[]),
    ...(drafts.length&&can('review.decide')?[{id:'act-review',group:'Actions',label:`Review drafts (${drafts.length})`,keywords:'approve editorial queue',icon:<ShieldCheck size={16}/>,run:()=>changeView('review')}]:[]),
    ...(CHANNELS.some(c=>c.mode==='supported')&&can('channels.manage')?[{id:'act-connect',group:'Actions',label:'Connect a channel',keywords:'oauth authorize facebook instagram linkedin provider',icon:<Send size={16}/>,run:()=>changeView('channels')}]:[]),
    {id:'act-refresh',group:'Actions',label:'Refresh workspace data',keywords:'reload sync',icon:<RefreshCw size={16}/>,run:()=>refresh().catch(e=>setError(String(e)))},
    {id:'act-signout',group:'Actions',label:'Sign out',keywords:'logout leave',icon:<LogOut size={16}/>,run:()=>{mutate('/api/auth/logout').then(r=>{if(r)window.location.href='/login';});}},
    ...data.workspaces.filter(w=>w.id!==workspaceId).map(w=>({id:'ws-'+w.id,group:'Workspace',label:'Switch to '+w.name,hint:w.role,keywords:'workspace change '+w.name,icon:<LayoutDashboard size={16}/>,run:()=>setWorkspaceId(w.id)})),
  ];
  return <div className="app-layout">
    <Atmosphere intensity={view==='overview'?'overview':'workspace'}/>
    <header className="topbar"><div className="top-left">
      <button className="menu-btn" aria-label="Open menu" aria-expanded={sidebarOpen} onClick={e=>{e.currentTarget.focus();setSidebarOpen(true);}}><Menu size={22}/></button>
      <span className="top-logo">s2s2s.</span>
      <WorkspaceSwitcher workspaces={data.workspaces} activeId={workspaceId} onSelect={setWorkspaceId} className="ws-header"/></div>
      <div className="top-actions"><span className="top-health"><span className="status-dot"/> SYSTEM ONLINE</span><button className="cmd-trigger" aria-label="Search — open command palette" title="Search commands (⌘K)" onClick={()=>setCmdOpen(true)}><CommandIcon size={15}/><span className="cmd-trigger-label">Search</span></button><button className="icon-button" title="Refresh" aria-label="Refresh" onClick={()=>refresh().catch(e=>setError(String(e)))}><RefreshCw size={17}/></button>{can('content.create')&&<button className="primary small" aria-label="New signal" onClick={openComposer}><Plus size={16}/> <span className="btn-label">New signal</span></button>}</div></header>
    <nav className="nav-bar" aria-label="Main navigation">{NAV.map(([key,label,Icon])=><button key={key} className={'nav-tab '+(view===key?'active':'')} aria-current={view===key?'page':undefined} onClick={()=>changeView(key)}><Icon size={16} strokeWidth={1.8}/><span>{label}</span>{key==='review'&&contents.some(c=>c.status==='draft')?<em>{contents.filter(c=>c.status==='draft').length}</em>:null}</button>)}</nav>
      <main className="content-area"><div className="page-head"><div><Label>SYSTEM / {view.toUpperCase()}</Label><h1>{({overview:'Signal intelligence',sources:'Sources',studio:'Content studio',flow:'Signal flow',calendar:'Publication calendar',channels:'Connected channels',review:'Editorial review',pulse:'Performance pulse',library:'Asset library',developer:'Developer interface',settings:'System settings'} as Record<View,string>)[view]}</h1></div><span className="system-id">SYSTEM ID / S.001</span></div>
      {error&&<div className="alert error" role="alert"><CircleAlert size={18}/>{error}<button onClick={()=>setError('')} aria-label="Dismiss"><X size={16}/></button></div>}
      {notice&&<div className="alert success" role="status"><CheckCircle2 size={18}/>{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss"><X size={16}/></button></div>}
      {view==='overview'&&<>
        {/* §08 — Editorial operational hero. The Organic Signal Engine artwork is
            integrated as a bleeding atmospheric field (not an isolated square); it
            stays the experimental geometry adapter until canonical masters exist. */}
        <section className="ws-hero material edge-light">
          <div className="ws-hero-field" aria-hidden="true"><SignalShape shape={shapeForKey(ws?.id||'s2s2s')} size={320} className="ws-hero-shape"/></div>
          <div className="ws-hero-main">
            <Label>WORKSPACE / OPERATIONAL HOME</Label>
            <h2 className="ws-hero-title">{ws?.name}</h2>
            <p className="ws-hero-state">{nextStep?<>Next step · <strong>{nextStep.label}</strong></>:'Fully provisioned — every setup step complete.'}</p>
            <div className="ws-hero-stats">
              <span><b>{liveChannels.length}</b> channel{liveChannels.length===1?'':'s'}</span>
              <span><b>{contents.length}</b> record{contents.length===1?'':'s'}</span>
              <span><b>{publishedP.length}</b> published</span>
              <span className={setupDone<4?'warn':''}><b>{setupDone}/4</b> setup</span>
            </div>
            <div className="ws-intro-cta">
              {nextStep
                ? <button className="primary small" onClick={()=>nextStep.to==='studio'&&can('content.create')?openComposer():changeView(nextStep.to)}>{nextStep.label}<ArrowRight size={14}/></button>
                : can('content.create')&&<button className="primary small" onClick={openComposer}><Plus size={15}/> New signal</button>}
              <button className="secondary small" onClick={()=>setCmdOpen(true)}><CommandIcon size={14}/> Commands <kbd className="cta-kbd">⌘K</kbd></button>
            </div>
          </div>
        </section>
        {setupDone<4&&<section className="onboard" aria-label="Workspace setup progress">
          {onboard.map((s,i)=><button key={s.label} className={'onboard-step'+(s.done?' done':'')+(s===nextStep?' next':'')} onClick={()=>changeView(s.to)}>
            <span className="onboard-num" aria-hidden="true">{s.done?<Check size={13}/>:i+1}</span>
            <span className="onboard-label">{s.label}</span>
          </button>)}
        </section>}
        {/* §10 — Unified signal instrument. Source → Synthesis → Social as one
            composition with directional links expressing the real pipeline, not
            three identical dashboard cards. Every count is live state. */}
        <div className="signal-instrument material edge-light">{metrics.flatMap((m,i)=>[
          ...(i>0?[<span className="si-link" key={'l'+m.signal} aria-hidden="true"><ArrowRight size={16} strokeWidth={1.6}/></span>]:[]),
          <button className="si-node" key={m.signal} onClick={()=>changeView(m.to)}>
            <span className="si-prefix">{m.signal}</span>
            <span className="si-value">{m.value.toLocaleString()}</span>
            <span className="si-name">{m.name}</span>
            <span className="si-detail">{m.detail} <ArrowRight size={11} className="metric-go"/></span>
          </button>
        ])}</div>
        <div className="cockpit-grid">
          <section className="panel"><div className="panel-head"><h2>Publication pipeline</h2><button className="text-button" onClick={()=>changeView('calendar')}>Calendar <ArrowRight size={14}/></button></div>
            {pipe.length?<div className="pipeline-stats">{pipe.map(x=><button className="pipe-stat" key={x.s} onClick={()=>changeView('calendar')}><b>{x.n}</b><span className={'pill state-'+x.s}>{x.s.replaceAll('_',' ')}</span></button>)}</div>
              :<Empty icon={<Send size={20}/>} title="No publications yet" body="Approve a draft and schedule it to a connected channel." onAction={()=>changeView('studio')} action="Open studio"/>}</section>
          <section className="panel"><div className="panel-head"><h2>Review queue</h2>{drafts.length?<button className="text-button" onClick={()=>changeView('review')}>Review <ArrowRight size={14}/></button>:<span>CLEAR</span>}</div>
            {drafts.length?<><div className="queue-figure">{drafts.length}</div><p className="muted micro" style={{margin:'0 0 14px'}}>awaiting editorial approval</p>{drafts.slice(0,4).map(c=><div className="list-row" key={c.id}><strong>{c.title}</strong><StatePill value={c.status}/></div>)}</>
              :<Empty icon={<ShieldCheck size={20}/>} title="Review queue is clear" body="Newly ingested or drafted content lands here before scheduling." onAction={()=>changeView('studio')} action="Open studio"/>}</section>
          <section className="panel"><div className="panel-head"><h2>Channel health</h2><button className="text-button" onClick={()=>changeView('channels')}>Channels <ArrowRight size={14}/></button></div>
            {liveChannels.length?<>{liveChannels.some(a=>a.status==='needs_reauth')&&<p className="error-text" style={{margin:'0 0 10px'}}>Reauthorization required on {liveChannels.filter(a=>a.status==='needs_reauth').length} channel(s).</p>}{liveChannels.map(a=><div className="connected-row" key={a.id}><div><strong>{a.display_name}</strong><small>{a.provider}{a.expires_at?' · expires '+df(a.expires_at):''}</small></div><StatePill value={a.status}/></div>)}</>
              :<Empty icon={<RadioTower size={20}/>} title="No channels connected" body="Connect a Facebook Page, Instagram or LinkedIn account to publish." onAction={()=>changeView('channels')} action="Connect channels"/>}</section>
        </div>
        <div className="overview-grid"><section className="panel"><div className="panel-head"><h2>Execution log</h2><span>ATTEMPTS · RECEIPTS</span></div>
          {execLog.length?execLog.map(p=><div className="list-row large-row" key={p.id}><div><strong>{p.title}</strong><small>{p.provider} · {p.account_name} · attempt {p.attempt_count??0}{p.failure_code?' · '+p.failure_code:''}</small><small>{p.confirmed_at?'Receipt'+(p.evidence_source?' · '+p.evidence_source:'')+' · '+df(p.confirmed_at):p.next_attempt_at?'Next attempt '+df(p.next_attempt_at):df(p.scheduled_at)}</small>{p.error_message&&<p className="error-text">{p.error_message}</p>}</div><div className="exec-side"><StatePill value={p.status}/>{p.remote_url&&<a className="text-button" href={p.remote_url} target="_blank" rel="noreferrer">Open <ExternalLink size={12}/></a>}</div></div>)
            :<Empty icon={<Activity size={20}/>} title="No execution activity yet" body="Once a scheduled publication runs, its attempts and provider receipts appear here." onAction={()=>changeView('calendar')} action="View calendar"/>}</section>
          <section className="panel"><div className="panel-head"><h2>Signal activity</h2><span>LAST 7 DAYS</span></div><Chart events={events}/></section></div>
      </>}
      {view==='sources'&&<div className="two-col"><section className="panel"><div className="panel-head"><h2>Folder ingestion</h2><span>S₁ / SOURCE</span></div><p className="lead">Turn local folders of captions, hashtags, and creative assets into traceable drafts.</p><div className="path-box"><FolderInput size={18}/><code>content/inbox/{ws?.slug}/</code></div>
        <pre className="code-sample">{`my-campaign/\n├── post.json\n├── caption.md\n├── hashtags.txt\n└── assets/\n    └── cover.jpg`}</pre><p className="muted">The worker can scan every 30 seconds. Unchanged folders are skipped via a content fingerprint.</p><button className="primary" disabled={busy} onClick={importNow}><ArrowDownToLine size={17}/> {busy?'Scanning…':'Import folders now'}</button></section>
        <section className="panel"><div className="panel-head"><h2>Ingestion principles</h2><span>POLICY / V1</span></div><div className="principle"><span>01</span><div><strong>Source integrity</strong><p>Captions and tags are preserved. Uploaded files are copied into local media storage.</p></div></div><div className="principle"><span>02</span><div><strong>Review by default</strong><p>Imported posts remain drafts until an owner approves them.</p></div></div><div className="principle"><span>03</span><div><strong>Authorized automation</strong><p>Automated scheduling needs an explicit global switch, post opt-in, and exact account IDs.</p></div></div><div className="divider-line"/><h3>Latest imported signals</h3>{contents.filter(c=>c.source_path).slice(0,5).map(c=><div className="list-row" key={c.id}><strong>{c.title}</strong><StatePill value={c.status}/></div>)}</section></div>}
      {view==='studio'&&<section className="studio-view">
        <div className="studio-bar">
          <div className="studio-bar-meta"><span className="studio-count">{contents.length}</span> record{contents.length===1?'':'s'}{drafts.length>0&&<span className="studio-sub"> · {drafts.length} in draft</span>}</div>
          {can('content.create')&&<button className="primary small" onClick={openComposer}><Plus size={15}/> <span className="btn-label">Compose signal</span></button>}
        </div>
        {contents.length?<div className="studio-grid">{contents.map(c=>{
          const words=c.caption.trim()?c.caption.trim().split(/\s+/).length:0;
          const asset=assets.find(a=>a.content_id===c.id);
          const folder=!!c.source_path;const SignalIcon=folder?FolderInput:FileText;
          return <article className={'studio-card state-'+c.status} key={c.id}>
            <header className="sc-head"><span className="sc-kind"><span className="sc-kind-ico"><SignalIcon size={13} strokeWidth={2}/></span>{folder?'FOLDER · S₁':'MANUAL · S₂'}</span><StatePill value={c.status}/></header>
            <h3 className="sc-title">{c.title}</h3>
            <p className="sc-caption">{c.caption}</p>
            {c.hashtags.length>0&&<div className="sc-tags">{c.hashtags.slice(0,3).map(t=><span key={t}>#{t}</span>)}{c.hashtags.length>3&&<span className="sc-tags-more">+{c.hashtags.length-3}</span>}</div>}
            <div className="sc-meta">{words} word{words===1?'':'s'} · {c.hashtags.length} tag{c.hashtags.length===1?'':'s'}{c.current_rev_no?' · rev '+c.current_rev_no:''}{asset?<> · <span className="sc-attach"><Library size={11}/> {asset.name}</span></>:''}</div>
            <footer className="sc-foot"><time className="sc-date">{df(c.created_at)}</time>
              <div className="sc-actions">
                {c.status==='draft'&&can('review.decide')&&<button className="sc-act" disabled={busy} onClick={()=>approve(c.id)} aria-label={'Approve '+c.title}><Check size={14}/> Approve</button>}
                {['approved','scheduled'].includes(c.status)&&can('publications.schedule')&&<button className="sc-act sc-act-primary" onClick={()=>{setScheduleId(c.id);setSelectedAccounts([]);}} aria-label={'Schedule '+c.title}><CalendarDays size={14}/> Schedule</button>}
              </div></footer>
          </article>;})}</div>
        :<section className="panel"><Empty title="Your studio is empty" body="Create a signal or import a folder of post assets and text." onAction={openComposer} action="Create draft"/></section>}
      </section>}
      {view==='flow'&&<div className="flow-view"><div className="panel flow-canvas"><div className="panel-head"><h2>Signal-to-signal lifecycle</h2><span>S₁ → S₂ → S₃ → FEEDBACK</span></div><SignalArtwork/><div className="flow-labels"><span>S₁ SOURCE</span><span>S₂ SYNTHESIS</span><span>S₃ SOCIAL</span></div></div>
        <div className="lifecycle-board">{lanes.map(l=><section className="panel lane" key={l.key}><div className="lane-head"><h3>{l.title}</h3><span className="lane-count">{l.cards.length}</span></div>
          {l.cards.length?<>{l.cards.slice(0,8).map(c=><button className="lane-card" key={c.id} onClick={()=>changeView(l.to)}><strong>{c.title}</strong><div className="lane-card-foot"><small>{c.sub}</small><StatePill value={c.status}/></div></button>)}{l.cards.length>8&&<button className="text-button" onClick={()=>changeView(l.to)}>+{l.cards.length-8} more <ArrowRight size={13}/></button>}</>
            :<p className="muted micro">{l.empty}</p>}</section>)}</div>
        <div className="panel"><strong>Automation contract</strong><p className="muted">This board reflects live state — drafts, approvals, scheduled jobs and confirmed deliveries. Visual workflow editing, RSS triggers, AI synthesis, rule builders, and performance-driven loops are roadmap modules, not shipped functionality.</p></div></div>}
      {view==='calendar'&&<>
        <section className="panel"><div className="panel-head"><h2>{monthLabel}</h2><div className="cal-nav"><button className="icon-button" aria-label="Previous month" onClick={()=>{setCalOffset(o=>o-1);setCalDay(null);}}><ChevronLeft size={17}/></button>{calOffset!==0&&<button className="text-button" onClick={()=>{setCalOffset(0);setCalDay(null);}}>Today</button>}<button className="icon-button" aria-label="Next month" onClick={()=>{setCalOffset(o=>o+1);setCalDay(null);}}><ChevronRight size={17}/></button></div></div>
          <div className="cal-grid">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=><div className="cal-dow" key={d}>{d}</div>)}
            {Array.from({length:calFirstDow},(_,i)=><div className="cal-cell blank" key={'b'+i}/>)}
            {Array.from({length:calDays},(_,i)=>{const day=i+1;const k=`${calYear}-${calMonth}-${day}`;const items=publications.filter(p=>dayKeyOf(p.scheduled_at)===k);
              if(!items.length)return <div className="cal-cell" key={day}><span className="cal-num">{day}</span></div>;
              const attn=items.some(p=>['failed','needs_reconcile','needs_reauth'].includes(p.status));
              return <button className={'cal-cell has'+(calDay===k?' sel':'')} key={day} aria-label={`${day}, ${items.length} publication(s)`} onClick={()=>setCalDay(calDay===k?null:k)}><span className="cal-num">{day}</span><span className={'cal-dot'+(attn?' attn':'')}>{items.length}</span></button>;})}</div></section>
        <section className="panel"><div className="panel-head"><h2>{calDay?'Selected day':'Scheduled & delivered'}</h2>{calDay?<button className="text-button" onClick={()=>setCalDay(null)}>Clear <X size={13}/></button>:<span>{publications.length} TARGET JOBS</span>}</div>
          {calList.length?calList.map(p=><div className="list-row large-row" key={p.id}><div><strong>{p.title}</strong><small>{p.provider} · {p.account_name}</small><small>{df(p.scheduled_at)} · {p.confirmed_at?'Receipt'+(p.evidence_source?' · '+p.evidence_source:''):p.remote_id?'Receipt: '+p.remote_id:'No receipt yet'}</small>{p.error_message&&<p className="error-text">{p.error_message}</p>}</div><div className="exec-side"><StatePill value={p.status}/>{p.remote_url&&<a className="text-button" href={p.remote_url} target="_blank" rel="noreferrer">Open <ExternalLink size={12}/></a>}</div></div>):<Empty title="Nothing scheduled yet" body="Approve a draft and choose a connected destination account." onAction={()=>changeView('studio')} action="Go to studio"/>}</section></>}
      {view==='channels'&&<>{selectTx&&discovered.length>0&&can('channels.manage')&&<div className="panel"><div className="panel-head"><h2>Select accounts to connect</h2><span>{discovered.length} DISCOVERED</span></div><p className="muted">Authorization succeeded. Choose which discovered accounts to add to {ws?.name}. Nothing is connected until you confirm.</p><fieldset className="account-select"><legend>Discovered accounts</legend>{discovered.map(d=><label key={d.externalId}><input type="checkbox" checked={picks.includes(d.externalId)} onChange={e=>setPicks(x=>e.target.checked?[...x,d.externalId]:x.filter(t=>t!==d.externalId))}/><span>{d.displayName}<small>{d.provider} · {d.accountType}</small></span></label>)}</fieldset><div className="modal-actions"><button className="secondary" type="button" onClick={()=>{setSelectTx(null);setDiscovered([]);setPicks([]);}}>Cancel</button><button className="primary" type="button" disabled={busy||!picks.length} onClick={connectDiscovered}><Plus size={15}/> Connect selected</button></div></div>}<div className="channel-grid">{CHANNELS.map(provider=>{
        const linked=accounts.filter(a=>a.provider===provider.id && a.status!=='disconnected');
        return <section className="panel channel-card" key={provider.id}><div className="channel-top"><div className="channel-icon"><ProviderIcon id={provider.id} size={19}/></div><span className={'pill '+(provider.mode==='supported'?'connected':'planned')}>{provider.mode==='supported'?'API ADAPTER':'PLANNED'}</span></div><h2>{provider.name}</h2><p>{provider.detail}</p>{linked.length?linked.map(a=><div className="connected-row" key={a.id}><div><strong>{a.display_name}</strong><small>{a.status}{a.status==='connected'?' · capability unverified until confirmed':''}{a.expires_at?' · expires '+df(a.expires_at):''}</small></div>{can('channels.manage')&&<div className="row-actions">{a.status==='needs_reauth'&&<a className="text-button" href={`/api/oauth/start?provider=${provider.id}&workspaceId=${workspaceId}&reconnect=${a.id}`}>Reauthorize</a>}<button className="text-button" disabled={busy} onClick={()=>disconnect(a.id)}>Disconnect</button></div>}</div>):<div className="muted micro">No accounts connected</div>}
          {provider.mode==='supported'&&can('channels.manage')&&<a className="secondary link-control" href={`/api/oauth/start?provider=${provider.id}&workspaceId=${workspaceId}`}><Plus size={15}/> Connect {provider.name}</a>}
        </section>;})}</div><div className="panel"><Label>IMPORTANT / PLATFORM REQUIREMENTS</Label><p className="muted">Connection and publishing permissions require approved developer apps. Facebook supports Pages, Instagram professional accounts, and LinkedIn member text posting in this starter. TikTok and Snapchat have no functional adapter yet. Reauthorization may be required when tokens expire.</p></div></>}
      {view==='review'&&<section className="panel"><div className="panel-head"><h2>Awaiting editorial approval</h2><span>{drafts.length} REQUESTS</span></div>{drafts.length?drafts.map(c=><div className="review-item" key={c.id}><div><span className="record-meta">S₂ / REVIEW{c.current_rev_no?' · REV '+c.current_rev_no:''}</span><h3>{c.title}</h3><PostPreview caption={c.caption} hashtags={c.hashtags} assetName={assets.find(a=>a.content_id===c.id)?.name}/></div>{can('review.decide')&&<button className="primary small" disabled={busy} onClick={()=>approve(c.id)}><Check size={16}/> Approve</button>}</div>):<Empty title="Review queue is clear" body="Newly ingested content will appear here before it can be scheduled." onAction={()=>changeView('studio')} action="Open studio"/>}</section>}
      {view==='pulse'&&<div className="two-col"><section className="panel"><div className="panel-head"><h2>Delivery intelligence</h2><span>S₃ / FEEDBACK</span></div>
        <div className="pulse-head"><div><div className="pulse-figure">{publishedP.length}</div><p className="muted micro" style={{margin:'6px 0 0'}}>confirmed publication receipts</p></div>{successRate!==null&&<div className="pulse-rate"><b>{successRate}%</b><span>delivery success</span></div>}</div>
        <div className="divider-line"/><div className="mini-metrics"><span>Scheduled <b>{scheduledP.length}</b></span><span>Failed <b>{failedP.length}</b></span><span>Needs reconciliation <b>{reconcileP.length}</b></span></div>
        <div className="divider-line"/><h3 style={{marginBottom:12}}>Confirmed receipts</h3>
        {receipts.length?receipts.map(p=><div className="list-row" key={p.id}><div><strong>{p.title}</strong><small>{p.provider} · {p.account_name}{p.evidence_source?' · '+p.evidence_source:''} · {df(p.confirmed_at)}</small></div>{p.remote_url?<a className="text-button" href={p.remote_url} target="_blank" rel="noreferrer">Open <ExternalLink size={12}/></a>:<StatePill value={p.status}/>}</div>):<p className="muted micro">No confirmed provider receipts yet. A receipt appears here only once a publication is verified delivered — status is never reported from an unconfirmed outcome.</p>}</section>
        <section className="panel"><div className="panel-head"><h2>Delivery by channel</h2><span>RECEIPTS</span></div>
        {byChannel.length?byChannel.map(x=><div className="connected-row" key={x.a.id}><div><strong>{x.a.display_name}</strong><small>{x.a.provider}</small></div><span className="lane-count">{x.n}</span></div>):<p className="muted micro" style={{marginBottom:0}}>No deliveries recorded yet.</p>}
        <div className="divider-line"/><div className="empty-graph"><Activity size={32}/><h3>Platform analytics not connected</h3><p>Reach, impressions, engagement and attribution require per-provider scopes, metrics mapping and a separate ingestion pipeline. No fabricated numbers.</p></div></section></div>}
      {view==='library'&&<section className="panel"><div className="panel-head"><h2>Verified media library</h2><span>{media?`${media.length} OBJECTS`:'LOADING'}</span></div>
        {can('content.create')&&<div className="path-box" style={{justifyContent:'space-between'}}><span><Library size={18}/> Upload is verified by content: type, size and dimensions are read from the bytes, never trusted from the filename.</span>
          <label className="secondary small" style={{cursor:uploading?'wait':'pointer',margin:0}}>{uploading?'Uploading…':<><ArrowDownToLine size={15}/> Upload asset</>}
            <input type="file" accept="image/*,video/mp4,video/quicktime" disabled={uploading} style={{display:'none'}} onChange={e=>{const f=e.target.files?.[0];if(f)uploadMedia(f);e.target.value='';}}/></label></div>}
        {mediaError&&<div className="alert error" role="alert"><CircleAlert size={16}/>{mediaError}<button onClick={()=>setMediaError('')} aria-label="Dismiss error"><X size={15}/></button></div>}
        {media===null?<div className="empty" aria-busy="true"><RefreshCw size={22}/><p>Loading workspace media…</p></div>
          :media.length===0?<Empty title="No verified media yet" body="Upload a JPEG, PNG, WebP, GIF, MP4 or MOV, or import a content folder. Each asset is content-addressed and integrity-checked." onAction={()=>changeView('sources')} action="Open sources"/>
          :<div className="asset-grid">{media.map(o=>{
            const src=`/api/media/${o.id}?workspaceId=${workspaceId}`;
            const presets=o.media_kind==='image'?['thumbnail','preview']:['poster','mp4_720'];
            const dims=o.media_kind==='video'&&o.durationSeconds!=null?`${o.durationSeconds.toFixed(1)}s`:(o.width&&o.height?`${o.width}×${o.height}`:'—');
            return <div className="asset-tile" key={o.id}><div className="asset-preview" style={{overflow:'hidden'}}>
              {o.media_kind==='image'
                // eslint-disable-next-line @next/next/no-img-element -- authenticated API-route bytes; next/image needs a custom loader for a private signed source
                ? <img src={src} alt={`Preview of ${o.mime_type} asset ${dims}`} loading="lazy" style={{width:'100%',height:'100%',objectFit:'cover'}}/>
                : <video src={src} controls preload="metadata" aria-label={`Video asset, ${dims}`} style={{width:'100%',height:'100%',objectFit:'cover'}}/>}
            </div>
            <strong>{o.media_kind==='image'?'Image':'Video'} · {dims}</strong>
            <small>{o.mime_type} · {(o.byteSize/1024).toFixed(0)} KB · <span className="pill connected" style={{padding:'1px 6px'}}><ShieldCheck size={11}/> verified</span></small>
            <div className="tag-row" style={{marginTop:6}}>{presets.map(p=>{
              const existing=o.renditions.find(r=>r.preset===p);
              const done=existing?.result_object_id;
              const status=existing?(done?'completed':existing.job_status||'queued'):null;
              return <span key={p} style={{display:'inline-flex',alignItems:'center',gap:4}}>
                {!existing&&can('content.create')&&<button className="text-button" onClick={()=>requestRendition(o.id,p)}>{p}</button>}
                {existing&&!done&&<span role="status" aria-live="polite" className="pill planned" style={{padding:'1px 6px'}}><Clock3 size={11}/> {p}: {status==='failed'?'failed':status==='retry_wait'?'retrying':status==='processing'?(existing.job_stage||'processing'):status}</span>}
                {done&&<a className="text-button" href={`${src}&rendition=${existing!.id}`} target="_blank" rel="noreferrer">{p} <ExternalLink size={12}/></a>}
              </span>;})}</div></div>;})}</div>}
        {assets.length>0&&media!==null&&<p className="muted micro" style={{marginTop:12}}>{assets.length} legacy content asset(s) exist. Run <code>npm run remediate-media</code> to bind verified ones onto the immutable object store.</p>}
      </section>}
      {view==='developer'&&<div className="two-col"><section className="panel"><div className="panel-head"><h2>Internal HTTP endpoints</h2><span>APP / V0.1</span></div><pre className="code-sample api-code">{`GET    /api/state\nPOST   /api/import\nPOST   /api/content\nPOST   /api/content/approve\nPOST   /api/publications\nDELETE /api/accounts\nGET    /api/oauth/start\nGET    /api/oauth/callback`}</pre><p className="muted">Authenticated, workspace-scoped application routes. Public /v1 API, SDK and webhooks are future deliverables.</p></section><section className="panel"><div className="panel-head"><h2>Developer principles</h2><span>CONTRACT</span></div>{[['Scoped access','Workspace authorization on every mutation'],['Secure credentials','AES-256-GCM encrypted platform tokens'],['Idempotence','Content hashes and publication keys'],['Delivery truth','Remote provider receipt before published status']].map(x=><div key={x[0]} className="principle"><CheckCircle2 size={16}/><div><strong>{x[0]}</strong><p>{x[1]}</p></div></div>)}</section></div>}
      {view==='settings'&&<div className="two-col"><section className="panel"><div className="panel-head"><h2>Workspace settings</h2><span>ACCESS</span></div><div className="settings-row"><span>Signed-in identity</span><strong>{data.user.email}</strong></div><div className="settings-row"><span>Workspace</span><strong>{ws?.name}</strong></div><div className="settings-row"><span>Editorial timezone</span><strong>{Intl.DateTimeFormat().resolvedOptions().timeZone}</strong></div><div className="settings-row"><span>Import path</span><code>content/inbox/{ws?.slug}</code></div><div className="settings-row"><span>Motion &amp; animation</span><MotionPreference/></div><button className="secondary" onClick={async()=>{if(await mutate('/api/auth/logout'))window.location.href='/login';}}><LogOut size={16}/> Sign out</button></section><section className="panel"><div className="panel-head"><h2>Operational safeguards</h2><span>SECURITY</span></div><div className="principle"><ShieldCheck size={16}/><div><strong>Approval is a publish gate</strong><p>Only approved or explicitly pre-authorized content can reach the worker.</p></div></div><div className="principle"><ShieldCheck size={16}/><div><strong>No blind retries</strong><p>Ambiguous platform outcomes are marked for reconciliation.</p></div></div><div className="principle"><ShieldCheck size={16}/><div><strong>Deployment readiness</strong><p>See docs/engineering/PRODUCTION-READINESS.md before hosting.</p></div></div></section></div>}
      <footer className="app-footer"><span><span className="status-dot"/> LOCAL FIRST · CONTROLLED PUBLISHING</span><span>s2s2s / API v0.1</span></footer></main>
    {sidebarOpen&&<div className="mobile-nav" ref={navRef} role="dialog" aria-modal="true" aria-label="Navigation menu">
      <div className="mobile-nav-head"><span className="top-logo">s2s2s.</span><button className="icon-button" aria-label="Close menu" onClick={()=>setSidebarOpen(false)}><X size={22}/></button></div>
      <WorkspaceSwitcher workspaces={data.workspaces} activeId={workspaceId} onSelect={setWorkspaceId} className="ws-mobile"/>
      <nav className="mobile-nav-list" aria-label="Main navigation">{NAV.map(([key,label,Icon])=><button key={key} className={view===key?'active':''} aria-current={view===key?'page':undefined} onClick={()=>changeView(key)}><Icon size={20} strokeWidth={1.7}/><span>{label}</span>{key==='review'&&contents.some(c=>c.status==='draft')?<em>{contents.filter(c=>c.status==='draft').length}</em>:null}</button>)}</nav>
      <div className="mobile-nav-foot"><span className="sidebar-status"><span className="status-dot"/> LOCAL WORKSPACE</span><span className="sidebar-credit">A MITTERBERGER:LAB PRODUCT</span></div></div>}
    {newPost&&<div className="modal-layer" ref={composerRef}><div className="modal-backdrop" onClick={closeComposer}/><form className="modal composer" role="dialog" aria-modal="true" aria-label="Compose signal" onSubmit={createPost}><div className="modal-head"><div><Label>S₂ / EDITORIAL STUDIO</Label><h2>Compose signal</h2></div><button type="button" className="icon-button" onClick={closeComposer} aria-label="Close"><X size={20}/></button></div>
      {error&&<div className="alert error" role="alert"><CircleAlert size={16}/>{error}</div>}
      <div className="composer-tabs" aria-label="Composer view">
        <button type="button" className={'ctab'+(composerPane==='edit'?' on':'')} aria-pressed={composerPane==='edit'} onClick={()=>setComposerPane('edit')}>Edit</button>
        <button type="button" className={'ctab'+(composerPane==='preview'?' on':'')} aria-pressed={composerPane==='preview'} onClick={()=>setComposerPane('preview')}>Preview</button>
      </div>
      <div className="composer-body" data-pane={composerPane}>
        <div className="composer-form">
          <label>Title <span className="field-count">{title.length}/180</span><input required maxLength={180} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Campaign / announcement"/></label>
          <label>Caption <span className="field-count">{caption.length.toLocaleString()} characters</span><textarea required rows={8} maxLength={10000} value={caption} onChange={e=>setCaption(e.target.value)} placeholder="Compose once — preview it on every channel before it ships."/></label>
          <div className="composer-field"><label>Hashtags <span className="muted">(space or comma separated)</span><input value={hashtags} onChange={e=>setHashtags(e.target.value)} placeholder="#automation #designops #innovation"/></label>
            {(()=>{const tags=[...new Set(hashtags.split(/[\s,]+/).map(h=>h.replace(/^#+/,'')).filter(Boolean))];return tags.length?<div className="hashtag-chips" aria-hidden="true">{tags.map(t=><span key={t}>#{t}</span>)}</div>:null;})()}
          </div>
          <fieldset className="channel-chips"><legend>Preview channels</legend>{CHANNELS.map(ch=>{const on=composerChannels.includes(ch.id);return <button type="button" key={ch.id} className={'chip '+(on?'on':'')} aria-pressed={on} onClick={()=>setComposerChannels(x=>on?x.filter(t=>t!==ch.id):[...x,ch.id])}><span className="chip-mark"><ProviderIcon id={ch.id} size={13}/></span>{ch.name}{ch.mode!=='supported'&&<span className="chip-note">planned</span>}</button>;})}</fieldset>
        </div>
        <div className="composer-preview"><div className="cp-top"><Label>LIVE PREVIEW</Label><span className="cp-not-dest">rendering · not a publish destination</span></div>
          {composerChannels.length?composerChannels.map(id=>{const ch=CHANNELS.find(c=>c.id===id);const body=composeCaption(caption,hashtags.split(/[\s,]+/).filter(Boolean));const limit=CHAR_LIMITS[id];const over=limit?body.length-limit:0;
            return <div className="channel-preview" key={id}><div className="cp-head"><span className="cp-avatar"><ProviderIcon id={id} size={15}/></span><span className="cp-identity"><strong>{ch?.name}</strong><small>{ch?.mode==='supported'?'Publish adapter available':'Planned — preview only'}</small></span>{limit?<span className={'cp-count'+(over>0?' over':'')}>{body.length}{limit<10000?` / ${limit}`:''}</span>:null}</div>
              <p className="cp-body">{body?(over>0?body.slice(0,limit):body):<span className="muted">Your composed post appears here…</span>}{over>0?<span className="cp-trunc"> …+{over} over limit</span>:null}</p></div>;})
            :<p className="muted micro">Select at least one channel to preview.</p>}
          <p className="helper-note">Previews show how the shared post renders per platform. The draft is saved channel-agnostic — choose destination accounts when you schedule.</p>
        </div>
      </div>
      <div className="modal-actions"><button type="button" className="secondary" onClick={closeComposer}>Cancel</button><button type="submit" disabled={busy} className="primary"><Plus size={16}/> {busy?'Saving…':'Save draft'}</button></div></form></div>}
    {scheduleId&&selectedContent&&<div className="modal-layer" ref={scheduleRef}><div className="modal-backdrop" onClick={()=>setScheduleId(null)}/><form className="modal" role="dialog" aria-modal="true" aria-label="Schedule publication" onSubmit={schedule}><div className="modal-head"><div><Label>S₃ / PUBLISH</Label><h2>Schedule publication</h2></div><button type="button" className="icon-button" onClick={()=>setScheduleId(null)} aria-label="Close"><X size={20}/></button></div><p className="muted">{selectedContent.title}</p>
      {error&&<div className="alert error" role="alert"><CircleAlert size={16}/>{error}</div>}
      <label>Publish at ({Intl.DateTimeFormat().resolvedOptions().timeZone})<input required type="datetime-local" value={scheduleTime} onChange={e=>setScheduleTime(e.target.value)}/></label>
      <fieldset className="account-select"><legend>Destination accounts</legend>{accounts.filter(a=>a.status==='connected').length?accounts.filter(a=>a.status==='connected').map(a=><label key={a.id}><input type="checkbox" checked={selectedAccounts.includes(a.id)} onChange={e=>setSelectedAccounts(x=>e.target.checked?[...x,a.id]:x.filter(t=>t!==a.id))}/><span>{a.display_name}<small>{a.provider}</small></span></label>):<p className="muted">No connected accounts. Connect one under Channels.</p>}</fieldset>
      <p className="helper-note">Every selected account creates an independent tracked publication. Publishing is irreversible on the destination platform.</p><div className="modal-actions"><button className="secondary" type="button" onClick={()=>setScheduleId(null)}>Cancel</button><button className="primary" type="submit" disabled={busy||!selectedAccounts.length||!scheduleTime}><CalendarDays size={16}/> Schedule</button></div></form></div>}
    {cmdOpen&&<CommandPalette open onClose={()=>setCmdOpen(false)} commands={commands}/>}
  </div>;
}
// §12 — Compact contextual empty state. Caller supplies a meaning-specific icon
// (never the repetitive lightning bolt); falls back only where none is given.
function Empty({title,body,onAction,action,icon}:{title:string;body:string;onAction:()=>void;action:string;icon?:React.ReactNode}){
  return <div className="empty"><span className="empty-ico" aria-hidden="true">{icon??<Zap size={20}/>}</span><div className="empty-text"><h3>{title}</h3><p>{body}</p></div><button className="secondary small" onClick={onAction}>{action}<ArrowRight size={14}/></button></div>;
}
// Generic (channel-agnostic) rendering of the exact caption+hashtags an editor
// is approving — the composed artifact, labelled as a preview, never faked metrics.
function PostPreview({caption,hashtags,assetName}:{caption:string;hashtags:string[];assetName?:string}){
  return <div className="post-preview"><div className="pp-head"><span className="pp-avatar">S</span><div><strong>Composed post</strong><small>Preview · not yet published</small></div></div>
    {assetName&&<div className="pp-media"><Library size={16}/> {assetName}</div>}
    <p className="pp-body">{composeCaption(caption,hashtags)}</p></div>;
}
