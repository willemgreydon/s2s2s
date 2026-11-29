export const CHANNELS = [
  {id:'facebook',name:'Facebook Pages',mode:'supported',detail:'Page text and single image via Meta Graph API'},
  {id:'instagram',name:'Instagram',mode:'supported',detail:'Professional accounts; one public HTTPS image (no reels/carousels yet)'},
  {id:'linkedin',name:'LinkedIn',mode:'supported',detail:'Member text posts; media uploader not implemented'},
  {id:'tiktok',name:'TikTok',mode:'planned',detail:'Official Content Posting API: review, permission and media handling required'},
  {id:'snapchat',name:'Snapchat',mode:'planned',detail:'Public Profile API onboarding and media pipeline required'},
  {id:'threads',name:'Threads',mode:'planned',detail:'Threads API, account authorization and publishing workflows'},
  {id:'youtube',name:'YouTube',mode:'planned',detail:'YouTube Data API uploads and quota/verification controls'},
  {id:'pinterest',name:'Pinterest',mode:'planned',detail:'Pinterest API Pins, boards and media validation'},
  {id:'x',name:'X',mode:'planned',detail:'X API commercial access, posting policies and media support'},
] as const;
export type Platform = typeof CHANNELS[number]['id'];
export const PUBLISHABLE = new Set<string>(['facebook','instagram','linkedin']);

// ── Provider registry (Phase 05) ──────────────────────────────────────────────
// Typed, centralized, SECRET-FREE provider authorization metadata. Client
// credentials and endpoints that need validation live server-side in
// lib/server/registry.ts; this shared file only describes capabilities honestly.
// See docs/engineering/PROVIDER-AUTHORIZATION.md.

/** Platform-level implementation availability — distinct from per-account capability. */
export type ProviderImplState =
  | 'AVAILABLE'               // authorization foundation implemented
  | 'CONFIGURATION_REQUIRED'  // implemented, but client credentials are not configured
  | 'DEVELOPMENT_ONLY'
  | 'ACCESS_REVIEW_REQUIRED'  // needs provider app review before real use
  | 'NOT_IMPLEMENTED'
  | 'MANUAL_HANDOFF'          // API disallows our use case; export for manual posting
  | 'UNSUPPORTED';

// meta_unified_login = Instagram API with Unified Login, built on Facebook Login
// for Business: the authorization URL carries a Login Configuration ID (config_id)
// instead of `scope`, and the exchange yields a Business Integration System User
// Access Token (BISU/SUAT). threads_oauth = Threads' OWN app + host, independent of
// the Meta Graph credentials. See docs/decisions/ADR-0001-meta-unified-login.md.
export type AuthStrategy = 'meta_unified_login' | 'linkedin_oidc' | 'threads_oauth' | 'none';
export type RefreshStrategy = 'none' | 'token_exchange' | 'refresh_token' | 'reauth';

export type ProviderDef = {
  id: string;
  name: string;
  strategy: AuthStrategy;
  implState: ProviderImplState;
  /** PKCE S256 is only claimed where the provider's documented flow supports it. */
  pkce: boolean;
  pkceNote?: string;
  refresh: RefreshStrategy;
  revoke: 'supported' | 'unsupported' | 'reauth_only';
  /** Server-policy scopes requested at authorization (requested ≠ granted). */
  scopes: string[];
  accountType: string;
  /** Does an s2s2s publishing adapter exist (implemented ≠ account-eligible). */
  publishAdapter: boolean;
  docs: string;
  eligibility?: string;
};

export const PROVIDERS: Record<string, ProviderDef> = {
  facebook: {
    id: 'facebook', name: 'Facebook Pages', strategy: 'meta_unified_login', implState: 'AVAILABLE',
    pkce: false, pkceNote: 'Facebook Login for Business (server-side, confidential client, authorization-code grant) does not use PKCE; protected by state + exact redirect + client secret + the config_id.',
    // BISU/SUAT: refreshed via the BISU Token Management API, NOT fb_exchange_token.
    // Not implemented yet, so a stopped token means reauthorize (grounded, non-speculative).
    refresh: 'reauth', revoke: 'supported',
    // Under Unified Login these are configured into the config_id; `scope` is not sent.
    // Kept here as the scope set the configuration MUST contain (verified at grant time).
    scopes: ['public_profile','pages_show_list','pages_read_engagement','pages_manage_posts','business_management'],
    accountType: 'facebook_page', publishAdapter: true,
    docs: 'https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business', eligibility: 'Page as a shared business asset on the BISU; Pages discovered via /me/assigned_pages.',
  },
  instagram: {
    id: 'instagram', name: 'Instagram (Professional)', strategy: 'meta_unified_login', implState: 'AVAILABLE',
    pkce: false, pkceNote: 'Instagram API with Unified Login rides the same Facebook Login for Business config_id grant; no separate PKCE.',
    refresh: 'reauth', revoke: 'supported',
    // Verified correct identifiers for Unified Login (official permissions doc): the
    // plain instagram_* names — NOT instagram_business_* (Instagram-Login variants) and
    // NOT the non-existent instagram_content_publishing. public_profile is required.
    scopes: ['public_profile','instagram_basic','instagram_content_publish'],
    accountType: 'instagram_professional', publishAdapter: true,
    docs: 'https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login',
    eligibility: 'Professional (Business/Creator) account shared as a business asset; discovered via /me/assigned_instagram_accounts. Facebook Page NOT required under Unified Login.',
  },
  linkedin: {
    id: 'linkedin', name: 'LinkedIn (Personal)', strategy: 'linkedin_oidc', implState: 'AVAILABLE',
    pkce: false, pkceNote: 'LinkedIn member authorization-code flow uses a confidential client secret; PKCE is not part of its documented 3-legged flow for this product.',
    refresh: 'reauth', revoke: 'reauth_only',
    scopes: ['openid','profile','w_member_social'],
    accountType: 'linkedin_member', publishAdapter: true,
    docs: 'https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow',
    eligibility: 'Member posting (w_member_social) via the "S2S2S Personal" app. Organization posting needs the separate "S2S2S Community" app + Community Management API review (not implied by member access). Programmatic refresh tokens are used ONLY if the app is actually granted them.',
  },
  // Second, DISTINCT LinkedIn app identity ("S2S2S Community"). Organization
  // publishing via the Community Management API. Approval-gated: implState stays
  // ACCESS_REVIEW_REQUIRED until LinkedIn grants Community Management access, and
  // startAuthorization() refuses any provider whose implState !== 'AVAILABLE', so
  // this cannot initiate OAuth even once its own credentials are configured.
  // Credentials are resolved from its OWN env pair (never the Personal app's).
  linkedin_community: {
    id: 'linkedin_community', name: 'LinkedIn (Community / Organization)', strategy: 'linkedin_oidc', implState: 'ACCESS_REVIEW_REQUIRED',
    pkce: false, pkceNote: 'Same confidential-client flow as the Personal app, with its own client credentials; no PKCE in the documented 3-legged flow.',
    refresh: 'reauth', revoke: 'reauth_only',
    scopes: ['openid','profile','r_organization_social','w_organization_social','rw_organization_admin'],
    accountType: 'linkedin_organization', publishAdapter: false,
    docs: 'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/',
    eligibility: 'Organization discovery + role validation + organization publishing. Requires the Community Management API products APPROVED on the separate "S2S2S Community" LinkedIn app. Destination access is verified through OAuth grants + authorized organization roles — never assumed from the developer app Page.',
  },
  // Threads is an INDEPENDENT OAuth strategy: its own app credentials (THREADS_CLIENT_ID/
  // SECRET) and its own host (threads.net / graph.threads.net) — never the Meta Graph
  // credentials. Gated ACCESS_REVIEW_REQUIRED (no Threads accounts exist yet, app review
  // pending), so startAuthorization() refuses to initiate it even once creds are set.
  threads:   { id: 'threads', name: 'Threads', strategy: 'threads_oauth', implState: 'ACCESS_REVIEW_REQUIRED', pkce: false, pkceNote: 'Threads authorization-code flow uses a confidential client secret; PKCE is not part of its documented flow.', refresh: 'reauth', revoke: 'reauth_only', scopes: ['threads_basic','threads_content_publish'], accountType: 'threads_profile', publishAdapter: false, docs: 'https://developers.facebook.com/docs/threads/', eligibility: 'Independent Threads app credentials + Threads API access review. No adapter yet; represented but inert until credentials are supplied and access is approved.' },
  youtube:   { id: 'youtube', name: 'YouTube', strategy: 'none', implState: 'NOT_IMPLEMENTED', pkce: false, refresh: 'none', revoke: 'unsupported', scopes: [], accountType: 'youtube_channel', publishAdapter: false, docs: 'https://developers.google.com/youtube/v3' },
  pinterest: { id: 'pinterest', name: 'Pinterest', strategy: 'none', implState: 'NOT_IMPLEMENTED', pkce: false, refresh: 'none', revoke: 'unsupported', scopes: [], accountType: 'pinterest_board', publishAdapter: false, docs: 'https://developers.pinterest.com/docs/' },
  x:         { id: 'x', name: 'X', strategy: 'none', implState: 'NOT_IMPLEMENTED', pkce: false, refresh: 'none', revoke: 'unsupported', scopes: [], accountType: 'x_account', publishAdapter: false, docs: 'https://developer.x.com/' },
  tiktok:    { id: 'tiktok', name: 'TikTok', strategy: 'none', implState: 'MANUAL_HANDOFF', pkce: false, refresh: 'none', revoke: 'unsupported', scopes: [], accountType: 'tiktok_account', publishAdapter: false, docs: 'https://developers.tiktok.com/doc/content-sharing-guidelines/', eligibility: 'Direct Post API eligibility is not available to private/internal utilities; compliant manual handoff only. No browser automation.' },
  snapchat:  { id: 'snapchat', name: 'Snapchat', strategy: 'none', implState: 'ACCESS_REVIEW_REQUIRED', pkce: false, refresh: 'none', revoke: 'unsupported', scopes: [], accountType: 'snapchat_profile', publishAdapter: false, docs: 'https://developers.snap.com/', eligibility: 'Conditional on Public Profile API eligibility and permissions.' },
};

/** The capability dimensions an account may (or may not) have evidence for. */
export const CAPABILITIES = [
  'text_post','single_image','multi_image','carousel','video','short_video','stories',
  'link_post','media_upload','remote_process','remote_lookup','reconcile','native_idempotency',
  'analytics','account_metadata','token_refresh','revocation',
] as const;
export type Capability = typeof CAPABILITIES[number];
export function composeCaption(caption: string, hashtags: string[]) {
  const tags = [...new Set(hashtags.map(h=>h.trim().replace(/^#+/,'')).filter(Boolean))].map(h=>`#${h}`);
  return [caption.trim(),tags.join(' ')].filter(Boolean).join('\n\n');
}
