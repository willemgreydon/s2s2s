import { randomUUID } from 'node:crypto';
import { q, audit } from './db';
import { seal, type CredentialContext } from './vault';
import { openDiscoveredToken, platformForAccountType } from './oauth';
import { writeCapabilities, invalidateCapabilities } from './capabilities';

/**
 * Connection lifecycle (Phase 05). Explicit, permission-checked account selection;
 * stable external destination identity; account-substitution prevention;
 * reauthorization that updates credentials without changing identity; and
 * disconnection that preserves receipts. See PROVIDER-AUTHORIZATION.md (Tasks K/L/N).
 */

export type DiscoveredRow = {
  id: string; workspace_id: string; provider: string; external_account_id: string; account_type: string;
  display_name: string; username: string | null; grant_id: string; token_envelope: string; granted_scopes: string[];
};

export async function listDiscovered(workspaceId: string, transactionId: string): Promise<DiscoveredRow[]> {
  return (await q<DiscoveredRow>(
    `SELECT d.id,d.workspace_id,d.provider,d.external_account_id,d.account_type,d.display_name,d.username,
            d.grant_id,d.token_envelope,d.granted_scopes
       FROM provider_discovered_accounts d
       JOIN provider_authorization_transactions t ON t.id=d.transaction_id
      WHERE d.transaction_id=$1 AND d.workspace_id=$2 AND t.status='exchanged'`,
    [transactionId, workspaceId])).rows;
}

function accountTokenContext(workspaceId: string, provider: string, accountId: string): CredentialContext {
  return { workspaceId, provider, category: 'account_token', credentialId: accountId, accountId };
}

export class ConnectionError extends Error {}

/**
 * Connect the explicitly selected discovered accounts. The selection is bound to
 * the transaction, workspace and grant. For a reauthorization the selected
 * external id MUST match the existing account (AUTH-09 / Task L) — authorizing a
 * DIFFERENT account never silently replaces the destination an approval is bound to.
 * Caller must have re-checked channels.manage for this workspace.
 */
export async function connectSelected(args: {
  workspaceId: string; userId: string; transactionId: string; selections: string[];
}): Promise<{ connected: { accountId: string; provider: string; externalId: string }[] }> {
  const tx = (await q<{ reconnect_account_id: string | null; status: string }>(
    `SELECT reconnect_account_id,status FROM provider_authorization_transactions WHERE id=$1 AND workspace_id=$2`,
    [args.transactionId, args.workspaceId])).rows[0];
  if (!tx || tx.status !== 'exchanged') throw new ConnectionError('NO_DISCOVERY');

  // For a reauthorization, the external identity is fixed to the existing account.
  let reconnectExternalId: string | null = null, reconnectProvider: string | null = null;
  if (tx.reconnect_account_id) {
    const existing = (await q<{ provider: string; provider_account_id: string }>(
      `SELECT provider,provider_account_id FROM accounts WHERE id=$1 AND workspace_id=$2`,
      [tx.reconnect_account_id, args.workspaceId])).rows[0];
    if (!existing) throw new ConnectionError('RECONNECT_TARGET_MISSING');
    reconnectExternalId = existing.provider_account_id; reconnectProvider = existing.provider;
  }

  const discovered = await listDiscovered(args.workspaceId, args.transactionId);
  const bySelection = new Set(args.selections);
  const connected: { accountId: string; provider: string; externalId: string }[] = [];
  for (const d of discovered) {
    if (!bySelection.has(d.external_account_id)) continue;
    // AUTH-09: refuse to connect a different external account during a reconnect.
    if (reconnectExternalId && (d.external_account_id !== reconnectExternalId || platformForAccountType(d.account_type) !== reconnectProvider))
      throw new ConnectionError('ACCOUNT_SUBSTITUTION'); // do not overwrite A's identity with B

    const provider = platformForAccountType(d.account_type);
    const token = openDiscoveredToken(d);
    const existing = (await q<{ id: string }>(
      `SELECT id FROM accounts WHERE workspace_id=$1 AND provider=$2 AND provider_account_id=$3`,
      [args.workspaceId, provider, d.external_account_id])).rows[0];
    const accountId = existing?.id ?? randomUUID();
    const envelope = seal(token, accountTokenContext(args.workspaceId, provider, accountId));
    // Upsert: a reconnect updates credentials in place; the identity trigger guards it.
    await q(
      `INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,status,grant_id,client_config_id)
       VALUES($1,$2,$3,$4,$5,$6,'connected',$7,$8)
       ON CONFLICT (workspace_id,provider,provider_account_id)
         DO UPDATE SET display_name=EXCLUDED.display_name,encrypted_token=EXCLUDED.encrypted_token,
           status='connected',grant_id=EXCLUDED.grant_id,capabilities_verified_at=NULL`,
      [accountId, args.workspaceId, provider, d.external_account_id, d.display_name, envelope, d.grant_id,
       (await grantConfigId(d.grant_id))]);
    const realId = existing?.id ?? accountId;
    if (existing) await invalidateCapabilities(args.workspaceId, realId, 'reauthorized');
    await writeCapabilities(args.workspaceId, realId, provider, d.granted_scopes);
    await q(`UPDATE provider_discovered_accounts SET selected_account_id=$2 WHERE id=$1`, [d.id, realId]);
    await audit({ type: existing ? 'provider.account.reauthorized' : 'provider.account.connected',
      workspaceId: args.workspaceId, actorId: args.userId, subjectId: realId, outcome: provider, detail: d.account_type });
    connected.push({ accountId: realId, provider, externalId: d.external_account_id });
  }
  if (!connected.length) throw new ConnectionError('NOTHING_SELECTED');
  return { connected };
}

async function grantConfigId(grantId: string): Promise<string | null> {
  return (await q<{ client_config_id: string }>(`SELECT client_config_id FROM provider_grants WHERE id=$1`, [grantId])).rows[0]?.client_config_id ?? null;
}

/**
 * Disconnect an account locally: prevent new dispatch, preserve receipts and audit,
 * invalidate capabilities, destroy the local credential. A shared grant is NOT
 * revoked here (other destinations may depend on it) and no remote revocation is
 * claimed unless actually performed (Task N).
 */
export async function disconnectAccount(workspaceId: string, userId: string, accountId: string): Promise<void> {
  const acc = (await q<{ id: string }>(`SELECT id FROM accounts WHERE id=$1 AND workspace_id=$2`, [accountId, workspaceId])).rows[0];
  if (!acc) throw new ConnectionError('NOT_FOUND');
  // Pending jobs are canceled; published receipts remain for audit.
  await q(`UPDATE publication_targets SET status='canceled' WHERE workspace_id=$1 AND account_id=$2 AND status IN ('scheduled','retry_wait')`, [workspaceId, accountId]);
  await q(`UPDATE accounts SET status='disconnected', encrypted_token='revoked' WHERE id=$1 AND workspace_id=$2`, [accountId, workspaceId]);
  await invalidateCapabilities(workspaceId, accountId, 'disconnected');
  await audit({ type: 'provider.account.disconnected', workspaceId, actorId: userId, subjectId: accountId, outcome: 'local', detail: 'local disconnect; credential destroyed; receipts preserved' });
}
