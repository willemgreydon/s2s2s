import { z } from 'zod';
import { assertSameOrigin, requireUser, requirePermission, responseError } from '@/lib/server/auth';
import { connectSelected, ConnectionError } from '@/lib/server/connections';
export const runtime = 'nodejs';

/**
 * Connect explicitly selected discovered accounts (Phase 05, Task K/L). CSRF-
 * protected, permission rechecked at persist time. Reauthorizing a different
 * external account than the one being reconnected is rejected (ACCOUNT_SUBSTITUTION).
 */
export async function POST(request: Request) {
  try {
    await assertSameOrigin();
    const user = await requireUser();
    const data = z.object({
      workspaceId: z.uuid(), transactionId: z.uuid(),
      selections: z.array(z.string().min(1).max(200)).min(1).max(100),
    }).parse(await request.json());
    await requirePermission(user.id, data.workspaceId, 'channels.manage');
    const result = await connectSelected({ workspaceId: data.workspaceId, userId: user.id, transactionId: data.transactionId, selections: data.selections });
    return Response.json({ ok: true, connected: result.connected });
  } catch (e) {
    if (e instanceof ConnectionError) return Response.json({ error: e.message }, { status: 400 });
    return responseError(e);
  }
}
