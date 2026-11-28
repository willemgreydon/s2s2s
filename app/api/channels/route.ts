import { z } from 'zod';
import { requireUser, requirePermission, responseError } from '@/lib/server/auth';
import { q } from '@/lib/server/db';
import { PROVIDERS } from '@/lib/shared/providers';
import { providerConfig } from '@/lib/server/registry';
export const runtime = 'nodejs';

/**
 * Channels overview (Phase 05). Secret-free: provider implementation/config status
 * and connected accounts with a DERIVED connection state + capability summary. No
 * tokens, secrets, PKCE verifiers or raw provider payloads are ever returned.
 */
type AccountRow = {
  id: string; provider: string; provider_account_id: string; display_name: string; status: string;
  expires_at: string | null; capabilities_verified_at: string | null;
  caps_total: number; caps_supported: number;
};

/** Honest connection lifecycle, derived from status + capability evidence (no redundant column). */
function connectionState(a: AccountRow): string {
  if (a.status === 'disconnected') return 'DISCONNECTED';
  if (a.status === 'needs_reauth') return 'NEEDS_REAUTH';
  if (a.status === 'revoked') return 'REVOKED';
  if (a.status === 'access_restricted') return 'ACCESS_RESTRICTED';
  if (a.status === 'connected_unverified') return 'CONNECTED_UNVERIFIED';
  if (a.expires_at && new Date(a.expires_at).getTime() <= Date.now()) return 'NEEDS_REAUTH';
  if (!a.capabilities_verified_at || a.caps_supported === 0) return 'CONNECTED_UNVERIFIED';
  return 'ACTIVE';
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const workspaceId = z.uuid().parse(new URL(request.url).searchParams.get('workspaceId'));
    await requirePermission(user.id, workspaceId, 'channels.read');

    const providers = Object.values(PROVIDERS).map(p => {
      const cfg = providerConfig(p.id)!;
      return { id: p.id, name: p.name, state: cfg.runtimeState, strategy: p.strategy, pkce: p.pkce,
        refresh: p.refresh, publishAdapter: p.publishAdapter, eligibility: p.eligibility ?? null, docs: p.docs };
    });

    const accounts = (await q<AccountRow>(
      `SELECT a.id,a.provider,a.provider_account_id,a.display_name,a.status,a.expires_at,a.capabilities_verified_at,
              COUNT(c.*)::int AS caps_total, COUNT(c.*) FILTER (WHERE c.state='supported')::int AS caps_supported
         FROM accounts a LEFT JOIN provider_capabilities c ON c.account_id=a.id
        WHERE a.workspace_id=$1 GROUP BY a.id ORDER BY a.provider, a.display_name`, [workspaceId])).rows;

    return Response.json({
      providers,
      accounts: accounts.map(a => ({
        id: a.id, provider: a.provider, externalId: a.provider_account_id, displayName: a.display_name,
        status: a.status, connectionState: connectionState(a), expiresAt: a.expires_at,
        capabilitiesVerifiedAt: a.capabilities_verified_at,
        capabilities: { total: a.caps_total, supported: a.caps_supported },
      })),
    });
  } catch (e) { return responseError(e); }
}
