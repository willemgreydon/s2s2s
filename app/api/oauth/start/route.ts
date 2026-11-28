import { cookies } from 'next/headers';
import { requireUser, requirePermission, COOKIE_NAME } from '@/lib/server/auth';
import { startAuthorization } from '@/lib/server/oauth';
export const runtime = 'nodejs';

/**
 * Begin provider authorization (Phase 05). Authenticated + channels.manage, bound
 * to the initiating session; the durable transaction carries provider, client
 * config, state digest and (where supported) a sealed PKCE verifier. The provider
 * and endpoint come from the trusted registry — never from arbitrary query input.
 */
export async function GET(request: Request) {
  const origin = process.env.APP_URL || 'http://localhost:3000';
  const params = new URL(request.url).searchParams;
  const providerId = params.get('provider') || '';
  const workspaceId = params.get('workspaceId') || '';
  const reconnectAccountId = params.get('reconnect');

  const user = await requireUser().catch(() => null);
  if (!user) return Response.redirect(`${origin}/login`, 302);
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return Response.redirect(`${origin}/app?error=invalid_connection_request`, 302);
  // Connecting a provider account is channel management, not mere membership.
  const allowed = await requirePermission(user.id, workspaceId, 'channels.manage').then(() => true, () => false);
  if (!allowed) return Response.redirect(`${origin}/app?error=invalid_connection_request`, 302);

  const sessionToken = (await cookies()).get(COOKIE_NAME)?.value || '';
  const result = await startAuthorization({
    workspaceId, userId: user.id, sessionToken, providerId,
    reconnectAccountId: reconnectAccountId && /^[0-9a-f-]{36}$/i.test(reconnectAccountId) ? reconnectAccountId : null,
  });
  if ('error' in result) return Response.redirect(`${origin}/app?view=channels&error=${result.error}`, 302);
  return Response.redirect(result.url, 302);
}
