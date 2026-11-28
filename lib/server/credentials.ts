import { q } from './db';
import { open, openLegacyOrContext, seal, type CredentialContext } from './vault';
import { PROVIDERS } from '../shared/providers';

/**
 * Credential access + refresh (Phase 05). The worker opens account tokens ONLY
 * through this narrow interface (Task O); nothing else decrypts provider secrets.
 * The refresh engine is provider-aware and fenced against concurrent refresh
 * (Task J / AUTH-11): a compare-and-swap on cred_version + a refresh lease ensure
 * a stale refresh never overwrites a newer authoritative credential.
 */

function accountCtx(t: { workspace_id: string; provider: string; account_id: string }): CredentialContext {
  return { workspaceId: t.workspace_id, provider: t.provider, category: 'account_token', credentialId: t.account_id, accountId: t.account_id };
}

/**
 * Open a publication target's account access token. Handles both the v2 vault
 * envelope (new connections) and a legacy v1 envelope (pre-Phase-05 accounts).
 * A legacy envelope is usable but flagged so lifecycle code can require re-encryption.
 * Throws if the envelope cannot be opened at all (→ caller treats as needs_reauth).
 */
export function openAccountToken(t: { workspace_id: string; provider: string; account_id: string; encrypted_token: string }): { token: string; legacy: boolean } {
  const r = openLegacyOrContext(t.encrypted_token, accountCtx(t));
  return { token: r.value, legacy: r.legacy };
}

// ── Capability execution gate (Task O) ──────────────────────────────────────────
/** The capability a publication needs, from provider + media shape. */
export function requiredCapability(provider: string, assetCount: number): string {
  if (provider === 'linkedin') return 'text_post';
  return assetCount >= 1 ? 'single_image' : 'text_post';
}

/**
 * Does the account's capability evidence BLOCK this operation? Unknown-by-default
 * applies to accounts that have evidence (every Phase-05 connection seeds it). An
 * account with NO evidence rows at all is a legacy (pre-registry) account and keeps
 * Phase-04 behavior until reauthorized — the one documented compatibility boundary.
 */
export async function capabilityGate(accountId: string, capability: string): Promise<{ block: boolean; state: string; reason: string } | null> {
  const rows = (await q<{ capability: string; state: string; reason: string | null }>(
    `SELECT capability,state,reason FROM provider_capabilities WHERE account_id=$1`, [accountId])).rows;
  if (rows.length === 0) return null; // legacy account: no registry evidence → Phase-04 behavior
  const row = rows.find(r => r.capability === capability);
  if (row && row.state === 'supported') return { block: false, state: 'supported', reason: '' };
  return { block: true, state: row?.state ?? 'unknown', reason: row?.reason ?? `no verified evidence for ${capability}` };
}

// ── Credential state derivation (Task I) ────────────────────────────────────────
const EXPIRY_BUFFER_MS = 10 * 60 * 1000;
export function deriveCredentialState(row: { state: string; access_expires_at: string | null }): string {
  if (['revoked', 'disconnected', 'needs_reauth', 'refreshing'].includes(row.state)) return row.state;
  if (!row.access_expires_at) return row.state === 'unknown' ? 'unknown' : 'valid'; // unknown expiry ≠ non-expiring
  const t = new Date(row.access_expires_at).getTime();
  if (t <= Date.now()) return 'expired';
  if (t - Date.now() <= EXPIRY_BUFFER_MS) return 'expiring';
  return 'valid';
}

// ── Token payload packing (access + optional rotating refresh token) ────────────
export function packToken(v: { access: string; refresh?: string }): string { return JSON.stringify(v); }
export function unpackToken(s: string): { access: string; refresh?: string } {
  try { const o = JSON.parse(s); if (o && typeof o.access === 'string') return o; } catch { /* legacy raw token */ }
  return { access: s };
}

// ── Refresh engine (provider-aware, fenced) ─────────────────────────────────────
export type RefreshOutcome =
  | { kind: 'rotated'; accessToken: string; refreshToken?: string; accessExpiry?: number | null; refreshExpiry?: number | null }
  | { kind: 'invalid_grant' } | { kind: 'unsupported' } | { kind: 'temporary' } | { kind: 'ambiguous' };
export interface CredentialRefresher { refresh(current: { access: string; refresh?: string }): Promise<RefreshOutcome>; }

export type RefreshResult = 'REFRESHED' | 'LOCKED' | 'STALE' | 'NEEDS_REAUTH' | 'UNSUPPORTED' | 'TEMPORARY' | 'AMBIGUOUS';

type CredRow = {
  id: string; workspace_id: string; provider: string; category: string; grant_id: string | null;
  token_envelope: string; cred_version: number;
};

/**
 * Refresh one credential under a lease + CAS fence. Concurrency contract (AUTH-11):
 *  - LOCKED  : another refresh owns the live lease — we do not touch the row.
 *  - STALE   : our rotated token lost the CAS race to a newer version — discarded,
 *              never written over the winner.
 *  - rotation is persisted atomically with a version bump; a still-valid refresh
 *    token is kept when the provider returns no replacement.
 *  - ambiguous outcomes transition to NEEDS_REAUTH (we never assume the old refresh
 *    token survived a possibly-rotated-but-lost response).
 */
export async function refreshCredential(credentialId: string, deps: { refresher: CredentialRefresher; leaseOwner: string; leaseMs?: number }): Promise<RefreshResult> {
  const leaseMs = deps.leaseMs ?? 60_000;
  const base = (await q<CredRow & { provider: string }>(`SELECT id,workspace_id,provider,category,grant_id,token_envelope,cred_version FROM provider_credentials WHERE id=$1`, [credentialId])).rows[0];
  if (!base) throw new Error('credential not found');
  const strategy = PROVIDERS[base.provider]?.refresh;
  if (strategy === 'none' || strategy === 'reauth') return 'UNSUPPORTED'; // not refreshable → reauthorize instead

  // Acquire the refresh lease (CAS): only if free or expired, and not mid-refresh.
  const leased = (await q<{ cred_version: number; refresh_lease_token: string; token_envelope: string }>(
    `UPDATE provider_credentials SET state='refreshing', refresh_lease_owner=$2, refresh_lease_token=gen_random_uuid(),
        refresh_lease_expires_at=now() + make_interval(secs => $3::float/1000.0), updated_at=now()
      WHERE id=$1 AND (refresh_lease_owner IS NULL OR refresh_lease_expires_at < now()) AND state <> 'refreshing'
      RETURNING cred_version, refresh_lease_token, token_envelope`,
    [credentialId, deps.leaseOwner, leaseMs])).rows[0];
  if (!leased) return 'LOCKED';

  const ctx: CredentialContext = { workspaceId: base.workspace_id, provider: base.provider, category: base.category, credentialId: base.id, grantId: base.grant_id };
  const current = unpackToken(open(leased.token_envelope, ctx));
  let outcome: RefreshOutcome;
  try { outcome = await deps.refresher.refresh(current); }
  catch { outcome = { kind: 'temporary' }; } // a thrown refresh is treated as a transient failure, lease released

  const clearLease = (extra: string, params: unknown[]) =>
    q(`UPDATE provider_credentials SET refresh_lease_owner=NULL, refresh_lease_token=NULL, refresh_lease_expires_at=NULL, updated_at=now()${extra}
        WHERE id=$1 AND refresh_lease_token=$2`, [credentialId, leased.refresh_lease_token, ...params]);

  if (outcome.kind === 'temporary') { await clearLease(`, state='valid'`, []); return 'TEMPORARY'; }
  if (outcome.kind === 'unsupported') { await clearLease(`, state='valid'`, []); return 'UNSUPPORTED'; }
  if (outcome.kind === 'invalid_grant') { await clearLease(`, state='needs_reauth', last_failure_code='INVALID_GRANT'`, []); return 'NEEDS_REAUTH'; }
  if (outcome.kind === 'ambiguous') { await clearLease(`, state='needs_reauth', last_failure_code='AMBIGUOUS_ROTATION'`, []); return 'AMBIGUOUS'; }

  // rotated: keep an existing still-valid refresh token if the provider omitted one.
  const newEnvelope = seal(packToken({ access: outcome.accessToken, refresh: outcome.refreshToken ?? current.refresh }), ctx);
  const fenced = await q(
    `UPDATE provider_credentials SET token_envelope=$3, cred_version=cred_version+1, state='valid',
        access_expires_at=$4, refresh_expires_at=COALESCE($5, refresh_expires_at), last_refresh_at=now(), last_validated_at=now(),
        refresh_lease_owner=NULL, refresh_lease_token=NULL, refresh_lease_expires_at=NULL, last_failure_code=NULL, updated_at=now()
      WHERE id=$1 AND cred_version=$2 AND refresh_lease_token=$6`,
    [credentialId, leased.cred_version, newEnvelope,
     outcome.accessExpiry ? new Date(outcome.accessExpiry).toISOString() : null,
     outcome.refreshExpiry ? new Date(outcome.refreshExpiry).toISOString() : null, leased.refresh_lease_token]);
  if ((fenced.rowCount ?? 0) === 0) { await clearLease(`, state='valid'`, []); return 'STALE'; } // a newer version won; discard our rotation AND release the lease
  return 'REFRESHED';
}
