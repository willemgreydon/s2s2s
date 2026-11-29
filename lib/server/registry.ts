import { createHash, randomBytes } from 'node:crypto';
import { PROVIDERS, type ProviderDef, type ProviderImplState } from '../shared/providers';

/**
 * Server-only provider configuration resolution (Phase 05). Resolves client
 * credentials and endpoints from TRUSTED server config — never from request
 * input. The redirect URI is derived from APP_URL only (never from a Host or
 * forwarded-host header), so a canonical callback cannot be spoofed (Task E).
 */

// Centralized, format-validated provider API versions (Task B). Adapters never
// hardcode a version string; they call these. Update after verifying current docs.
export const META_GRAPH_VERSION = () => {
  const v = process.env.META_GRAPH_VERSION || 'v27.0';
  if (!/^v\d+\.\d+$/.test(v)) throw new Error('META_GRAPH_VERSION must look like "v27.0"');
  return v;
};
export const LINKEDIN_VERSION = () => {
  const v = process.env.LINKEDIN_VERSION || '202609';
  if (!/^\d{6}$/.test(v)) throw new Error('LINKEDIN_VERSION must be "YYYYMM" (e.g. 202609)');
  return v;
};

export type ProviderConfig = {
  def: ProviderDef;
  clientId: string | null;
  clientSecret: string | null;
  /** Login Configuration ID (config_id) for the Unified Login / Facebook Login for
   *  Business flow. Not a secret; identifies the permission+asset configuration. */
  configId: string | null;
  clientConfigId: string;        // stable identity of the app configuration (for binding/scoping)
  configured: boolean;
  /** Runtime availability = static impl state narrowed by whether creds are configured. */
  runtimeState: ProviderImplState;
};

function metaCreds() { return { id: process.env.META_CLIENT_ID || null, secret: process.env.META_CLIENT_SECRET || null }; }
// The one S2S2S Social app exposes a SEPARATE Login Configuration per use case —
// Facebook Login for Business (Pages) and Instagram Unified Login — so each provider
// resolves ONLY its own config_id and a flow never requests the other's permission set.
// Both share the same META_CLIENT_ID/SECRET (one app, multiple configurations).
function metaConfigId(providerId: string) {
  return (providerId === 'instagram' ? process.env.META_INSTAGRAM_CONFIG_ID : process.env.META_FACEBOOK_CONFIG_ID) || null;
}
function threadsCreds() { return { id: process.env.THREADS_CLIENT_ID || null, secret: process.env.THREADS_CLIENT_SECRET || null }; }
function linkedinCreds() { return { id: process.env.LINKEDIN_CLIENT_ID || null, secret: process.env.LINKEDIN_CLIENT_SECRET || null }; }
function linkedinCommunityCreds() { return { id: process.env.LINKEDIN_COMMUNITY_CLIENT_ID || null, secret: process.env.LINKEDIN_COMMUNITY_CLIENT_SECRET || null }; }

export function providerConfig(providerId: string): ProviderConfig | null {
  const def = PROVIDERS[providerId];
  if (!def) return null;
  let clientId: string | null = null, clientSecret: string | null = null, configId: string | null = null;
  let clientConfigId = `${providerId}:unconfigured`;
  let configured = false;
  if (def.strategy === 'meta_unified_login') {
    const c = metaCreds(); clientId = c.id; clientSecret = c.secret; configId = metaConfigId(providerId);
    // Unified Login is not usable without the Login Configuration ID, so it is part of
    // "configured" — and the binding key includes it so a transaction is scoped to the
    // exact configuration it was started with.
    configured = !!(clientId && clientSecret && configId);
    clientConfigId = clientId ? `meta:${clientId}:${configId ?? 'noconfig'}` : 'meta:unconfigured';
  } else if (def.strategy === 'threads_oauth') {
    const c = threadsCreds(); clientId = c.id; clientSecret = c.secret;
    configured = !!(clientId && clientSecret);
    clientConfigId = clientId ? `threads:${clientId}` : 'threads:unconfigured';
  } else if (def.strategy === 'linkedin_oidc') {
    // Two distinct LinkedIn apps: resolve each provider from its OWN credential
    // pair so a code/token for one app is never exchanged with the other's secret.
    const c = providerId === 'linkedin_community' ? linkedinCommunityCreds() : linkedinCreds();
    clientId = c.id; clientSecret = c.secret;
    configured = !!(clientId && clientSecret);
    const ns = providerId === 'linkedin_community' ? 'linkedin_community' : 'linkedin';
    clientConfigId = c.id ? `${ns}:${c.id}` : `${ns}:unconfigured`;
  }
  const runtimeState: ProviderImplState =
    def.implState === 'AVAILABLE' && !configured ? 'CONFIGURATION_REQUIRED' : def.implState;
  return { def, clientId, clientSecret, configId, clientConfigId, configured, runtimeState };
}

/** The single trusted callback URI, derived only from APP_URL. */
export function callbackUri(): string {
  const base = process.env.APP_URL || 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/api/oauth/callback`;
}

/** Only known internal destinations are allowed as a post-authorization redirect. */
const SAFE_DESTS = new Set(['/app?view=channels', '/app']);
export function safePostAuthDest(dest: string | null | undefined): string {
  return dest && SAFE_DESTS.has(dest) ? dest : '/app?view=channels';
}

// ── PKCE (S256) — generated for every transaction; only SENT where supported ───
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function makePkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));                        // 43-char high-entropy verifier
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Build the provider authorization URL from trusted config. `provider` selects a
 * fixed, known authorization endpoint — never derived from request input. PKCE
 * parameters are attached ONLY when the provider def declares pkce support.
 */
export function buildAuthUrl(
  cfg: ProviderConfig,
  args: { state: string; redirectUri: string; scopes: string[]; challenge?: string },
): URL {
  const { def, clientId, configId } = cfg;
  const params: Record<string, string> = {
    client_id: clientId!, redirect_uri: args.redirectUri, response_type: 'code', state: args.state,
  };
  let url: URL;
  if (def.strategy === 'meta_unified_login') {
    // Facebook Login for Business / Unified Login: config_id REPLACES scope (Meta:
    // "scope ... should not be used"); permissions + assets come from the configuration.
    url = new URL(`https://www.facebook.com/${META_GRAPH_VERSION()}/dialog/oauth`);
    if (!configId) throw new Error('Unified Login requires a Meta Login Configuration ID (config_id): set META_FACEBOOK_CONFIG_ID / META_INSTAGRAM_CONFIG_ID');
    params.config_id = configId;
  } else if (def.strategy === 'threads_oauth') {
    url = new URL('https://threads.net/oauth/authorize');
    params.scope = args.scopes.join(',');
  } else if (def.strategy === 'linkedin_oidc') {
    url = new URL('https://www.linkedin.com/oauth/v2/authorization');
    params.scope = args.scopes.join(' ');
  } else throw new Error(`Provider ${def.id} has no interactive authorization strategy`);
  if (def.pkce && args.challenge) { params.code_challenge = args.challenge; params.code_challenge_method = 'S256'; }
  url.search = new URLSearchParams(params).toString();
  return url;
}
