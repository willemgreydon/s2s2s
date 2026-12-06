import { randomBytes, randomUUID } from 'node:crypto';
import { q, audit } from './db';
import { sha256 } from './security';
import { seal, open, type CredentialContext } from './vault';
import {
  providerConfig, callbackUri, buildAuthUrl, makePkce, safePostAuthDest, META_GRAPH_VERSION,
} from './registry';
import { PROVIDERS } from '../shared/providers';

/**
 * Secure OAuth authorization transaction lifecycle (Phase 05). See
 * docs/engineering/PROVIDER-AUTHORIZATION.md. Every transaction is durable,
 * short-lived, single-use and bound to its exact initiating user + session +
 * provider + client configuration. The PKCE verifier is stored sealed, never in
 * plaintext. Code exchange is performed through an injectable client so tests
 * exercise the full lifecycle without any network or real credentials.
 */

const TX_TTL_MS = 10 * 60 * 1000;

// ── Stage-specific OAuth diagnostics (M06.01 §04) ───────────────────────────────
// A typed failure that names the EXACT lifecycle stage, carried with a sanitized,
// non-secret correlation id for operator-facing debugging. safeDetail may only ever
// hold the provider's own error text or an HTTP status — never a token, code, secret
// or password (jsonOrThrow already truncates to the provider message / status).
export const OAUTH_STAGES = ['missing_credentials', 'missing_config', 'invalid_request', 'invalid_state',
  'session_or_state_invalid', 'not_authorized', 'provider_declined', 'token_exchange_failed',
  'identity_lookup_failed', 'asset_discovery_failed', 'no_assets_shared', 'persistence_failed',
  'access_review_required', 'insufficient_scope', 'unknown'] as const;
export type OAuthStage = typeof OAUTH_STAGES[number];
export class OAuthStageError extends Error {
  constructor(public stage: OAuthStage, public correlationId: string, public safeDetail?: string) {
    super(stage);
    this.name = 'OAuthStageError';
  }
}
/** A short, non-secret id to correlate an operator-visible failure with server logs. */
export function newCorrelationId(): string { return randomBytes(6).toString('hex'); }

/**
 * Returns scopes from requiredScopes that are absent in grantedScopes.
 * Used by exchangers to enforce that the token exchange returned the full
 * required permission set. Exported for testing.
 */
export function checkRequiredScopes(requiredScopes: string[], grantedScopes: string[]): string[] {
  return requiredScopes.filter(s => !grantedScopes.includes(s));
}
function safeMsg(e: unknown): string { return (e instanceof Error ? e.message : 'error').slice(0, 180); }

/** The destination platform (= accounts.provider) a discovered account type belongs to. */
export function platformForAccountType(accountType: string): string {
  if (accountType === 'facebook_page') return 'facebook';
  if (accountType === 'instagram_professional') return 'instagram';
  if (accountType === 'linkedin_member') return 'linkedin';
  if (accountType === 'linkedin_organization') return 'linkedin_community';
  return accountType;
}

export type StartContext = {
  workspaceId: string; userId: string; sessionToken: string;
  providerId: string; reconnectAccountId?: string | null; postAuthDest?: string | null;
};

/** Create a durable transaction and return the provider authorization URL. */
export async function startAuthorization(ctx: StartContext): Promise<{ url: string } | { error: string }> {
  const cfg = providerConfig(ctx.providerId);
  if (!cfg) return { error: 'unknown_provider' };
  if (PROVIDERS[ctx.providerId].strategy === 'none') return { error: 'provider_not_implemented' };
  // Approval barrier: only providers whose implementation is actually AVAILABLE may
  // start an authorization. This keeps approval-gated apps (e.g. linkedin_community
  // / ACCESS_REVIEW_REQUIRED) inert even once their own credentials are configured —
  // the one place that enforces "do not activate Community before external approval".
  if (cfg.def.implState !== 'AVAILABLE') return { error: 'provider_access_review_required' };
  if (!cfg.configured) return { error: `configure_${cfg.def.strategy === 'linkedin_oidc' ? 'linkedin' : 'meta'}_credentials` };

  // Each provider's own configured scopes. Under Meta Unified Login these are carried by
  // the config_id, not the URL — the list is the set that provider's configuration must
  // contain, stored for verification against the granted scopes at exchange time.
  const scopes = cfg.def.scopes;
  const txId = randomUUID();
  const state = randomBytes(32).toString('hex');
  const pkce = cfg.def.pkce ? makePkce() : null;
  const redirectUri = callbackUri();
  const verifierEnc = pkce
    ? seal(pkce.verifier, pkceContext(ctx.workspaceId, ctx.providerId, txId))
    : null;

  await q(
    `INSERT INTO provider_authorization_transactions
       (id,workspace_id,user_id,session_hash,provider,strategy,client_config_id,redirect_uri,scopes,
        state_hash,pkce_verifier_enc,reconnect_account_id,post_auth_dest,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now() + make_interval(secs => $14::float/1000.0))`,
    [txId, ctx.workspaceId, ctx.userId, sha256(ctx.sessionToken), ctx.providerId, cfg.def.strategy,
     cfg.clientConfigId, redirectUri, scopes, sha256(state), verifierEnc,
     ctx.reconnectAccountId ?? null, safePostAuthDest(ctx.postAuthDest), TX_TTL_MS]);

  await audit({ type: 'provider.authorization.started', workspaceId: ctx.workspaceId, actorId: ctx.userId,
    subjectId: null, outcome: ctx.providerId, detail: `strategy=${cfg.def.strategy} pkce=${!!pkce}` });

  return { url: buildAuthUrl(cfg, { state, redirectUri, scopes, challenge: pkce?.challenge }).toString() };
}

function pkceContext(workspaceId: string, provider: string, txId: string): CredentialContext {
  return { workspaceId, provider, category: 'pkce', credentialId: txId };
}

export type ConsumedTx = {
  id: string; workspace_id: string; user_id: string; provider: string; strategy: string;
  client_config_id: string; redirect_uri: string; scopes: string[];
  reconnect_account_id: string | null; post_auth_dest: string; verifier: string | null;
};

/**
 * Atomically consume a pending transaction: single-use (pending→consumed in one
 * UPDATE), expiry-checked, and bound to the SAME user + session + provider that
 * started it. Two concurrent callbacks cannot both win (AUTH-04). Returns null on
 * any mismatch — a valid provider response never bypasses this gate (AUTH-03).
 */
export async function consumeTransaction(args: {
  state: string; providerFromCallback?: string | null; userId: string; sessionToken: string;
}): Promise<ConsumedTx | null> {
  const r = await q<Omit<ConsumedTx, 'verifier'> & { pkce_verifier_enc: string | null }>(
    `UPDATE provider_authorization_transactions SET status='consumed', consumed_at=now()
      WHERE state_hash=$1 AND status='pending' AND expires_at>now() AND user_id=$2 AND session_hash=$3
      RETURNING id,workspace_id,user_id,provider,strategy,client_config_id,redirect_uri,scopes,
                reconnect_account_id,post_auth_dest,pkce_verifier_enc`,
    [sha256(args.state), args.userId, sha256(args.sessionToken)]);
  const tx = r.rows[0];
  if (!tx) return null;
  // Provider binding: a code issued for one provider is never exchanged against
  // another's token endpoint (AUTH-05). The callback cannot override the provider.
  if (args.providerFromCallback && args.providerFromCallback !== tx.provider) return null;
  const verifier = tx.pkce_verifier_enc ? open(tx.pkce_verifier_enc, pkceContext(tx.workspace_id, tx.provider, tx.id)) : null;
  return { ...tx, verifier };
}

// ── Code exchange + account discovery (injectable; no network in tests) ─────────
export type DiscoveredAccount = {
  externalId: string; accountType: string; displayName: string; username?: string; token: string;
};
export type ExchangeResult = {
  subject: string;             // authorizing external user id
  grantedScopes: string[];
  userToken: string;           // the authorizing user's token (sealed into the grant)
  userTokenExpiry?: number | null;
  discovered: DiscoveredAccount[];
};
export interface AuthExchanger { exchange(tx: ConsumedTx, code: string): Promise<ExchangeResult>; }

/** Persist the exchange result: the grant + its sealed user token + discovered
 *  accounts (NOT connected yet). Marks the transaction 'exchanged'. */
export async function recordExchange(tx: ConsumedTx, result: ExchangeResult): Promise<void> {
  const grantId = randomUUID();
  await q(
    `INSERT INTO provider_grants(id,workspace_id,provider,strategy,client_config_id,subject,granted_scopes,status)
     VALUES($1,$2,$3,$4,$5,$6,$7,'active')
     ON CONFLICT (workspace_id,provider,client_config_id,subject)
       DO UPDATE SET granted_scopes=EXCLUDED.granted_scopes,status='active',updated_at=now()
     RETURNING id`, [grantId, tx.workspace_id, tx.provider, tx.strategy, tx.client_config_id, result.subject, result.grantedScopes]);
  const gid = (await q<{ id: string }>(
    `SELECT id FROM provider_grants WHERE workspace_id=$1 AND provider=$2 AND client_config_id=$3 AND subject=$4`,
    [tx.workspace_id, tx.provider, tx.client_config_id, result.subject])).rows[0].id;
  // Seal the user grant token into the vault (user_grant credential). The sealing
  // context MUST key on the credential ROW id (as rotation + refresh reconstruct it),
  // so resolve any existing row id first — never seal with the grant id.
  const existingCred = (await q<{ id: string }>(`SELECT id FROM provider_credentials WHERE grant_id=$1 AND category='user_grant'`, [gid])).rows[0];
  const credId = existingCred?.id ?? randomUUID();
  const gctx: CredentialContext = { workspaceId: tx.workspace_id, provider: tx.provider, category: 'user_grant', credentialId: credId, grantId: gid };
  await q(
    `INSERT INTO provider_credentials(id,workspace_id,provider,category,grant_id,token_envelope,granted_scopes,
        scope_verified,issued_at,access_expires_at,state,last_validated_at)
     VALUES($1,$2,$3,'user_grant',$4,$5,$6,$7,now(),$8,'valid',now())
     ON CONFLICT (grant_id,category) WHERE grant_id IS NOT NULL
       DO UPDATE SET token_envelope=EXCLUDED.token_envelope,granted_scopes=EXCLUDED.granted_scopes,
         scope_verified=EXCLUDED.scope_verified,access_expires_at=EXCLUDED.access_expires_at,
         cred_version=provider_credentials.cred_version+1,state='valid',last_validated_at=now(),updated_at=now()`,
    [credId, tx.workspace_id, tx.provider, gid, seal(result.userToken, gctx), result.grantedScopes,
     result.grantedScopes.length > 0, result.userTokenExpiry ? new Date(result.userTokenExpiry).toISOString() : null]);

  for (const d of result.discovered) {
    const dId = randomUUID();
    const dctx: CredentialContext = { workspaceId: tx.workspace_id, provider: tx.provider, category: 'discovered', credentialId: dId };
    await q(
      `INSERT INTO provider_discovered_accounts(id,transaction_id,workspace_id,provider,external_account_id,
          account_type,display_name,username,grant_id,token_envelope,granted_scopes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (transaction_id,external_account_id) DO UPDATE SET token_envelope=EXCLUDED.token_envelope,
         display_name=EXCLUDED.display_name,username=EXCLUDED.username`,
      [dId, tx.id, tx.workspace_id, platformForAccountType(d.accountType),
       d.externalId, d.accountType, d.displayName, d.username ?? null, gid, seal(d.token, dctx), result.grantedScopes]);
    await audit({ type: 'provider.account.discovered', workspaceId: tx.workspace_id, actorId: tx.user_id,
      subjectId: null, outcome: tx.provider, detail: `${d.accountType}:${d.externalId}` });
  }
  await q(`UPDATE provider_authorization_transactions SET status='exchanged' WHERE id=$1`, [tx.id]);
}

/** Open a discovered account's sealed token (used only at selection time). */
export function openDiscoveredToken(row: { id: string; workspace_id: string; provider: string; token_envelope: string }): string {
  return open(row.token_envelope, { workspaceId: row.workspace_id, provider: row.provider, category: 'discovered', credentialId: row.id });
}

// ── Real network exchangers (used only outside tests) ───────────────────────────
async function jsonOrThrow(response: Response, place: string): Promise<Record<string, unknown>> {
  const body = await response.json().catch(() => ({}));
  const err = (body as { error?: { message?: string } }).error;
  if (!response.ok || err) throw new Error(`${place}: ${(err?.message || response.status).toString().slice(0, 200)}`);
  return body as Record<string, unknown>;
}

// Instagram API with Unified Login (Facebook Login for Business). Every call maps to a
// documented endpoint — no fb_exchange_token (that is a USER-token operation; a BISU/SUAT
// is not a user token), no /me/accounts. The code is exchanged for a Business Integration
// System User Access Token, which becomes each discovered asset's token (one BISU covers
// every shared asset in the portfolio). Docs:
// https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started
export const metaExchanger: AuthExchanger = {
  async exchange(tx, code) {
    const cid = newCorrelationId();
    const cfg = providerConfig(tx.provider)!;
    const graph = `https://graph.facebook.com/${META_GRAPH_VERSION()}`;
    // 1) Code → BISU access token. Per the Unified Login docs the exchange call takes
    //    only client_id + client_secret + code (no redirect_uri, no grant_type).
    let bisu: string;
    try {
      const tok = await jsonOrThrow(await fetch(`${graph}/oauth/access_token?` + new URLSearchParams({
        client_id: cfg.clientId!, client_secret: cfg.clientSecret!, code })), 'token');
      bisu = String(tok.access_token);
      if (!bisu || bisu === 'undefined') throw new Error('empty access_token in response');
    } catch (e) { throw new OAuthStageError('token_exchange_failed', cid, safeMsg(e)); }
    // 2) /me → the business integration system user (a stable subject id).
    let subject: string;
    try {
      const me = await jsonOrThrow(await fetch(`${graph}/me?` + new URLSearchParams({ fields: 'id', access_token: bisu })), 'me');
      subject = String(me.id);
    } catch (e) { throw new OAuthStageError('identity_lookup_failed', cid, safeMsg(e)); }
    // 3) PROVIDER-SPECIFIC, fault-isolated asset discovery. The Facebook flow must NOT
    //    call the Instagram edge: /me/assigned_instagram_accounts requires instagram_basic,
    //    which a Pages (PAGES_API) configuration never grants, so it errors — and the old
    //    code made that call MANDATORY for both providers, masking a perfectly good Page
    //    as a generic "connection failed". Each provider reads only its own asset edge,
    //    and an edge error is captured (not thrown) so stage 4 can classify it precisely.
    const discovered: DiscoveredAccount[] = [];
    let edgeError: string | null = null;
    if (tx.provider === 'instagram') {
      // Instagram professional accounts shared on the BISU (needs instagram_basic).
      try {
        const igs = await jsonOrThrow(await fetch(`${graph}/me/assigned_instagram_accounts?` + new URLSearchParams({
          fields: 'id,username', access_token: bisu })), 'assigned_instagram_accounts');
        for (const ig of (igs.data as Array<Record<string, unknown>>) ?? []) {
          if (!ig.id) continue;
          discovered.push({ externalId: String(ig.id), accountType: 'instagram_professional',
            displayName: String(ig.username ?? `IG ${ig.id}`), username: ig.username ? String(ig.username) : undefined, token: bisu });
        }
      } catch (e) { edgeError = safeMsg(e); }
    } else {
      // Facebook Pages shared on the BISU (system-user assigned_pages edge).
      try {
        const pages = await jsonOrThrow(await fetch(`${graph}/me/assigned_pages?` + new URLSearchParams({
          fields: 'id,name', access_token: bisu })), 'assigned_pages');
        for (const p of (pages.data as Array<Record<string, unknown>>) ?? []) {
          if (!p.id) continue;
          discovered.push({ externalId: String(p.id), accountType: 'facebook_page', displayName: String(p.name ?? `Page ${p.id}`), token: bisu });
        }
      } catch (e) { edgeError = safeMsg(e); }
    }
    // 4) Distinguish "the asset edge errored" (a missing permission / App Review / a
    //    restricted dev-mode account) from "the client shared nothing" (asset not
    //    selected during login, or not assigned to the app) — two different operator fixes.
    if (!discovered.length) {
      if (edgeError) throw new OAuthStageError('asset_discovery_failed', cid, edgeError);
      throw new OAuthStageError('no_assets_shared', cid);
    }
    // grantedScopes stays [] — requested ≠ granted; the actual granted permission set is
    // not verified here (carry-forward limitation), so scope_verified stays false.
    // BISU expiration is governed by the configuration (often "never"); it is NOT a user
    // token lifetime, so no expires_in is assumed. A stopped token → reauthorize.
    return { subject, grantedScopes: [], userToken: bisu, userTokenExpiry: null, discovered };
  },
};

export const linkedinExchanger: AuthExchanger = {
  async exchange(tx, code) {
    const cfg = providerConfig(tx.provider)!;
    const token = await jsonOrThrow(await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: cfg.clientId!, client_secret: cfg.clientSecret!, redirect_uri: tx.redirect_uri }) }), 'LinkedIn token');
    const profile = await jsonOrThrow(await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${token.access_token}` } }), 'LinkedIn profile');
    if (typeof profile.sub !== 'string') throw new Error('LinkedIn identity missing');
    const subject = `urn:li:person:${profile.sub}`;
    const grantedScopes = typeof token.scope === 'string' ? (token.scope as string).split(/[ ,]+/).filter(Boolean) : [];
    // Verify the token exchange returned ALL required scopes. A partial grant means the
    // user declined a permission — reject rather than connect with reduced capability.
    const missing = checkRequiredScopes(cfg.def.scopes, grantedScopes);
    if (missing.length > 0) {
      const cid = newCorrelationId();
      throw new OAuthStageError('insufficient_scope', cid, `missing: ${missing.join(',')}`);
    }
    return {
      subject, grantedScopes,
      userToken: String(token.access_token), userTokenExpiry: token.expires_in ? Date.now() + Number(token.expires_in) * 1000 : null,
      discovered: [{ externalId: subject, accountType: 'linkedin_member', displayName: String(profile.name ?? profile.given_name ?? 'LinkedIn member'), token: String(token.access_token) }],
    };
  },
};

export function exchangerFor(provider: string): AuthExchanger | null {
  const strategy = PROVIDERS[provider]?.strategy;
  if (strategy === 'meta_unified_login') return metaExchanger;
  if (strategy === 'linkedin_oidc') return linkedinExchanger;
  // threads_oauth: no exchanger yet; the provider is gated (ACCESS_REVIEW_REQUIRED) so
  // startAuthorization() refuses it before any callback can reach here.
  return null;
}
