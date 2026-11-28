import { z } from 'zod';
import { requireUser, requirePermission, responseError } from '@/lib/server/auth';
import { listDiscovered } from '@/lib/server/connections';
export const runtime = 'nodejs';

/**
 * Discovered accounts for a completed authorization transaction, for explicit
 * selection (Phase 05, Task K). Secret-free — the sealed per-account token is
 * never returned, only identity + type for the user to choose.
 */
export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const url = new URL(request.url);
    const workspaceId = z.uuid().parse(url.searchParams.get('workspaceId'));
    const transactionId = z.uuid().parse(url.searchParams.get('transaction'));
    await requirePermission(user.id, workspaceId, 'channels.manage');
    const rows = await listDiscovered(workspaceId, transactionId);
    return Response.json({
      discovered: rows.map(d => ({
        externalId: d.external_account_id, provider: d.provider, accountType: d.account_type,
        displayName: d.display_name, username: d.username,
      })),
    });
  } catch (e) { return responseError(e); }
}
