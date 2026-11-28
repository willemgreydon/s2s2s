import { randomUUID } from 'node:crypto';
import { q } from './db';
import { PROVIDERS, type Capability } from '../shared/providers';
import { META_GRAPH_VERSION, LINKEDIN_VERSION } from './registry';

/**
 * Account-specific capability evidence (Phase 05). UNKNOWN by default (AUTH-08).
 * A capability is only SUPPORTED when every layer lines up: the provider API
 * supports it, an s2s2s adapter implements it, the app is authorized, the account
 * is eligible, the needed scope is granted, the credential is usable AND we have
 * verified it. We never infer "supported" from a broad provider id, and a
 * requested scope never implies a granted one. See PROVIDER-AUTHORIZATION.md.
 */

export type CapabilityState =
  | 'supported' | 'unsupported' | 'unknown' | 'requires_permission'
  | 'requires_app_review' | 'requires_reauth' | 'temporarily_unavailable';

type Derived = { capability: Capability; state: CapabilityState; evidence: string; reason?: string };

/** Which adapter-backed capabilities each provider could have, and the scope that gates them. */
const ADAPTER_CAPS: Record<string, { capability: Capability; scope?: string }[]> = {
  facebook:  [{ capability: 'text_post', scope: 'pages_manage_posts' }, { capability: 'single_image', scope: 'pages_manage_posts' }],
  instagram: [{ capability: 'single_image', scope: 'instagram_content_publish' }],
  linkedin:  [{ capability: 'text_post', scope: 'w_member_social' }],
};

/**
 * Derive capability evidence from the provider and the GRANTED scopes. Granted
 * scopes come from the provider (LinkedIn returns them; Meta needs /me/permissions
 * — unknown when not fetched). With no granted-scope evidence, adapter-backed
 * capabilities stay UNKNOWN, never supported.
 */
export function deriveCapabilities(provider: string, grantedScopes: string[]): Derived[] {
  const adapter = PROVIDERS[provider]?.publishAdapter;
  const caps = ADAPTER_CAPS[provider] ?? [];
  const out: Derived[] = caps.map(({ capability, scope }) => {
    if (!adapter) return { capability, state: 'unsupported', evidence: 'adapter_static', reason: 'no adapter' };
    if (scope && grantedScopes.includes(scope)) return { capability, state: 'supported', evidence: 'scope_grant' };
    if (grantedScopes.length > 0 && scope) return { capability, state: 'requires_permission', evidence: 'scope_grant', reason: `missing scope ${scope}` };
    return { capability, state: 'unknown', evidence: 'adapter_static', reason: 'granted scopes not verified' };
  });
  // Formats we do NOT yet implement are explicitly unsupported, not silently absent.
  for (const c of ['carousel', 'video', 'stories', 'multi_image'] as Capability[])
    out.push({ capability: c, state: 'unsupported', evidence: 'adapter_static', reason: 'adapter not implemented (Phase 07–09)' });
  return out;
}

function apiVersion(provider: string): string {
  return provider === 'linkedin' ? LINKEDIN_VERSION() : META_GRAPH_VERSION();
}

/** Upsert capability evidence for an account (replaces prior evidence per capability). */
export async function writeCapabilities(workspaceId: string, accountId: string, provider: string, grantedScopes: string[]): Promise<void> {
  for (const d of deriveCapabilities(provider, grantedScopes)) {
    await q(
      `INSERT INTO provider_capabilities(id,workspace_id,account_id,capability,state,evidence_source,api_version,granted_scopes,reason,verified_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $5='supported' THEN now() ELSE NULL END)
       ON CONFLICT (account_id,capability) DO UPDATE SET state=EXCLUDED.state,evidence_source=EXCLUDED.evidence_source,
         api_version=EXCLUDED.api_version,granted_scopes=EXCLUDED.granted_scopes,reason=EXCLUDED.reason,
         verified_at=EXCLUDED.verified_at,updated_at=now()`,
      [randomUUID(), workspaceId, accountId, d.capability, d.state, d.evidence, apiVersion(provider), grantedScopes, d.reason ?? null]);
  }
  await q(`UPDATE accounts SET capabilities_verified_at=now() WHERE id=$1 AND workspace_id=$2`, [accountId, workspaceId]);
}

/**
 * Invalidate stale capability evidence after reauthorization, permission change,
 * revocation or API-version change. Evidence drops to REQUIRES_REAUTH / UNKNOWN,
 * never left asserting a stale "supported" (Task M).
 */
export async function invalidateCapabilities(workspaceId: string, accountId: string, reason: string): Promise<void> {
  await q(
    `UPDATE provider_capabilities SET state=CASE WHEN state='supported' THEN 'requires_reauth' ELSE 'unknown' END,
       reason=$3, verified_at=NULL, updated_at=now() WHERE account_id=$1 AND workspace_id=$2`,
    [accountId, workspaceId, reason]);
}

/** True iff the account has verified SUPPORTED evidence for `capability` (worker gate). */
export async function hasVerifiedCapability(accountId: string, capability: string): Promise<boolean> {
  const r = await q<{ state: string; expires_at: string | null }>(
    `SELECT state, expires_at FROM provider_capabilities WHERE account_id=$1 AND capability=$2`, [accountId, capability]);
  const row = r.rows[0];
  return !!row && row.state === 'supported' && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now());
}
