import { cookies } from 'next/headers';
import { requireUser, requirePermission, COOKIE_NAME } from '@/lib/server/auth';
import { audit } from '@/lib/server/db';
import { consumeTransaction, recordExchange, exchangerFor, OAuthStageError, newCorrelationId, type OAuthStage } from '@/lib/server/oauth';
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

  // Correlation id ties the operator-visible failure to the server log without exposing
  // any secret. The exchanger mints its own id for network-stage failures; we adopt it.
  let cid = newCorrelationId();
  try {
    // Meta returns ?error=... when the user cancels/declines at the dialog.
    if (providerError) throw new OAuthStageError('provider_declined', cid);
    if (!/^[a-f0-9]{64}$/.test(state) || !code) throw new OAuthStageError('invalid_state', cid);
    const tx = await consumeTransaction({ state, userId: user.id, sessionToken });
    if (!tx) { // expired, replayed, wrong user/session, or wrong provider
      await audit({ type: 'provider.authorization.replay_rejected', actorId: user.id, outcome: 'callback', detail: `no live transaction for state ref=${cid}` });
      throw new OAuthStageError('session_or_state_invalid', cid);
    }
    // Recheck CURRENT workspace authorization — consent being open does not grant it.
    const stillAllowed = await requirePermission(user.id, tx.workspace_id, 'channels.manage').then(() => true, () => false);
    if (!stillAllowed) { await audit({ type: 'provider.authorization.denied', workspaceId: tx.workspace_id, actorId: user.id, outcome: tx.provider, detail: `permission revoked during consent ref=${cid}` }); throw new OAuthStageError('not_authorized', cid); }

    const exchanger = exchangerFor(tx.provider);
    if (!exchanger) throw new OAuthStageError('unknown', cid);
    const result = await exchanger.exchange(tx, code); // may throw a stage-specific OAuthStageError
    try { await recordExchange(tx, result); }
    catch (e) { throw new OAuthStageError('persistence_failed', cid, e instanceof Error ? e.message.slice(0, 180) : undefined); }
    await audit({ type: 'provider.authorization.completed', workspaceId: tx.workspace_id, actorId: user.id, subjectId: null, outcome: tx.provider, detail: `discovered=${result.discovered.length} ref=${cid}` });
    return Response.redirect(`${base}/app?view=channels&select=${tx.id}`, 302);
  } catch (e) {
    const stage: OAuthStage = e instanceof OAuthStageError ? e.stage : 'unknown';
    if (e instanceof OAuthStageError) cid = e.correlationId;
    // Stage + correlation id + the provider's own safe message ONLY — never a token,
    // authorization code, secret or password reaches a log line.
    console.error('[oauth]', cid, stage, e instanceof OAuthStageError ? (e.safeDetail ?? '') : (e instanceof Error ? e.message.slice(0, 180) : ''));
    return Response.redirect(`${base}/app?view=channels&error=${stage}&ref=${cid}`, 302);
  }
}
