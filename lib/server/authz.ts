import { randomBytes } from 'node:crypto';
import { pool, q } from './db';
import { sha256 } from './security';
import { isRole, roleHas, type Permission, type Role } from '@/lib/shared/permissions';

// Pure authorization + session persistence. Deliberately free of next/headers
// so it can be exercised directly against Postgres in tests and reused by any
// runtime. The request/cookie wrappers live in ./auth.

export const COOKIE_NAME = 's2s2s_session';
export const INACTIVITY_DAYS = 7;   // sliding inactivity deadline
export const ABSOLUTE_DAYS = 30;    // hard session lifetime cap
const SLIDE_AFTER_MS = 60 * 60 * 1000;

export type SessionUser = { id: string; email: string };

/**
 * Resolve the user behind an opaque session token, or null for any
 * missing/expired/revoked session or disabled user. A session is valid only
 * while BOTH deadlines are future, the user is active, and the session predates
 * no password change.
 */
export async function sessionUser(token: string | undefined): Promise<SessionUser | null> {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = sha256(token);
  const result = await q<{ id: string; email: string; last_seen_at: string }>(
    `SELECT u.id, u.email, s.last_seen_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.expires_at > now() AND s.absolute_expires_at > now()
        AND u.status = 'active'
        AND s.created_at >= u.password_changed_at`,
    [hash]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > SLIDE_AFTER_MS) {
    await q(
      `UPDATE sessions SET last_seen_at = now(),
              expires_at = LEAST(now() + ($2 || ' days')::interval, absolute_expires_at)
        WHERE token_hash = $1`,
      [hash, String(INACTIVITY_DAYS)]
    );
  }
  return { id: row.id, email: row.email };
}

/** Create a session row and return the raw token (caller owns cookie/transport). */
export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await q(
    `INSERT INTO sessions(token_hash, user_id, expires_at, absolute_expires_at)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, now() + ($4 || ' days')::interval)`,
    [sha256(token), userId, String(INACTIVITY_DAYS), String(ABSOLUTE_DAYS)]
  );
  return token;
}

export async function deleteSession(token: string): Promise<void> {
  await q('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}

/** Revoke every session for a user (account disable, password change, recovery). */
export async function revokeUserSessions(userId: string): Promise<number> {
  const r = await q('DELETE FROM sessions WHERE user_id = $1', [userId]);
  return r.rowCount ?? 0;
}

export async function hasWorkspace(userId: string, workspaceId: string): Promise<boolean> {
  const result = await q(
    `SELECT 1 FROM memberships WHERE user_id = $1 AND workspace_id = $2 AND status = 'active'`,
    [userId, workspaceId]
  );
  return result.rowCount === 1;
}

/** Active membership → role. Throws FORBIDDEN when the user is not a member. */
export async function requireMembership(userId: string, workspaceId: string): Promise<Role> {
  const result = await q<{ role: string }>(
    `SELECT role FROM memberships WHERE user_id = $1 AND workspace_id = $2 AND status = 'active'`,
    [userId, workspaceId]
  );
  const role = result.rows[0]?.role;
  if (!role || !isRole(role)) throw new Error('FORBIDDEN');
  return role;
}

export async function assertWorkspace(userId: string, workspaceId: string): Promise<void> {
  await requireMembership(userId, workspaceId);
}

/**
 * The authorization boundary for workspace operations: active membership AND
 * the explicit permission. A workspace id in a request is never proof of
 * access — this is the check that makes it one.
 */
export async function requirePermission(userId: string, workspaceId: string, permission: Permission): Promise<Role> {
  const role = await requireMembership(userId, workspaceId);
  if (!roleHas(role, permission)) throw new Error('FORBIDDEN');
  return role;
}

/**
 * Membership mutations with final-owner protection, serialized against
 * concurrent writers. A workspace can never lose its last active OWNER. Pure of
 * next/headers so the invariant is testable directly against Postgres.
 * `losesOwner` is true when the operation strips the target's OWNER role.
 */
async function withLastOwnerGuard(
  workspaceId: string, userId: string, losesOwner: boolean,
  mutate: (c: import('pg').PoolClient) => Promise<number>
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = (await client.query<{ role: string }>(
      `SELECT role FROM memberships WHERE user_id = $1 AND workspace_id = $2 FOR UPDATE`,
      [userId, workspaceId])).rows[0];
    if (!current) throw new Error('NOT_FOUND');
    if (current.role === 'OWNER' && losesOwner) {
      const owners = (await client.query<{ n: string }>(
        `SELECT count(*) n FROM memberships WHERE workspace_id = $1 AND role = 'OWNER' AND status = 'active'`,
        [workspaceId])).rows[0];
      if (Number(owners.n) <= 1) throw new Error('INVALID_INPUT'); // would orphan the workspace
    }
    const affected = await mutate(client);
    if (!affected) throw new Error('NOT_FOUND');
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function setMemberRole(workspaceId: string, userId: string, role: Role): Promise<void> {
  await withLastOwnerGuard(workspaceId, userId, role !== 'OWNER', async c =>
    (await c.query(`UPDATE memberships SET role = $3, updated_at = now() WHERE user_id = $1 AND workspace_id = $2`,
      [userId, workspaceId, role])).rowCount ?? 0);
}

export async function removeMember(workspaceId: string, userId: string): Promise<void> {
  await withLastOwnerGuard(workspaceId, userId, true, async c =>
    (await c.query(`DELETE FROM memberships WHERE user_id = $1 AND workspace_id = $2`,
      [userId, workspaceId])).rowCount ?? 0);
}

/** Same-origin predicate for CSRF defense. A missing Origin header is rejected. */
export function isAllowedOrigin(origin: string | null, appUrl: string): boolean {
  if (!origin) return false;
  try { return origin === new URL(appUrl).origin; } catch { return false; }
}

export function responseError(error: unknown): Response {
  const message = error instanceof Error ? error.message : 'INTERNAL_ERROR';
  const code =
    message === 'UNAUTHORIZED' ? 401 :
    message === 'FORBIDDEN' ? 403 :
    message === 'INVALID_ORIGIN' ? 403 :
    message === 'THROTTLED' ? 429 :
    message === 'NOT_FOUND' ? 404 :
    message === 'CONFLICT' ? 409 :
    message === 'INVALID_INPUT' ? 400 : 500;
  if (code === 500) console.error('Request failed:', error);
  return Response.json({ error: code === 500 ? 'Internal server error' : message }, { status: code });
}
