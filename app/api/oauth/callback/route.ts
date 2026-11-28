import { cookies } from 'next/headers';
import { requireUser, requirePermission, COOKIE_NAME } from '@/lib/server/auth';
import { audit } from '@/lib/server/db';
import { consumeTransaction, recordExchange, exchangerFor } from '@/lib/server/oauth';
export const runtime = 'nodejs';

/**
 * OAuth callback (Phase 05). Transaction-bound rather than same-origin-gated: the
 * durable transaction (state digest + user + session + provider binding, single-
 * use, expiry) is the protection. A successful provider response NEVER bypasses
 * current application authorization — workspace permission is rechecked here. On
 * success we DISCOVER accounts and hand off to explicit selection (no auto-connect).
 */
export async function GET(request: Request) {
  const base = process.env.APP_URL || 'http://localhost:3000';
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code');
  const providerError = url.searchParams.get('error');

  const user = await requireUser().catch(() => null);
  if (!user) return Response.redirect(`${base}/login`, 302);
  const sessionToken = (await cookies()).get(COOKIE_NAME)?.value || '';

  try {
    if (!/^[a-f0-9]{64}$/.test(state) || !code || providerError) throw new Error('declined_or_missing');
    const tx = await consumeTransaction({ state, userId: user.id, sessionToken });
    if (!tx) { // expired, replayed, wrong user/session, or wrong provider
      await audit({ type: 'provider.authorization.replay_rejected', actorId: user.id, outcome: 'callback', detail: 'no live transaction for state' });
      throw new Error('transaction_invalid');
    }
    // Recheck CURRENT workspace authorization — consent being open does not grant it.
    const stillAllowed = await requirePermission(user.id, tx.workspace_id, 'channels.manage').then(() => true, () => false);
    if (!stillAllowed) { await audit({ type: 'provider.authorization.denied', workspaceId: tx.workspace_id, actorId: user.id, outcome: tx.provider, detail: 'permission revoked during consent' }); throw new Error('not_authorized'); }

    const exchanger = exchangerFor(tx.provider);
    if (!exchanger) throw new Error('no_exchanger');
    const result = await exchanger.exchange(tx, code);
    await recordExchange(tx, result);
    await audit({ type: 'provider.authorization.completed', workspaceId: tx.workspace_id, actorId: user.id, subjectId: null, outcome: tx.provider, detail: `discovered=${result.discovered.length}` });
    return Response.redirect(`${base}/app?view=channels&select=${tx.id}`, 302);
  } catch (e) {
    console.error('OAuth callback error', e instanceof Error ? e.message : e);
    return Response.redirect(`${base}/app?view=channels&error=connection_failed`, 302);
  }
}
