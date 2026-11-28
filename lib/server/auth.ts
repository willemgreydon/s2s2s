import { cookies, headers } from 'next/headers';
import {
  ABSOLUTE_DAYS, COOKIE_NAME, createSession, deleteSession, isAllowedOrigin, sessionUser, type SessionUser,
} from './authz';

// Request/cookie-bound wrappers around the pure authorization layer (./authz).
// Routes import from here; tests import the pure layer directly.
export {
  COOKIE_NAME, createSession, deleteSession, revokeUserSessions, hasWorkspace,
  requireMembership, assertWorkspace, requirePermission, responseError,
  setMemberRole, removeMember,
} from './authz';
export type { SessionUser } from './authz';
export type { Role, Permission } from '@/lib/shared/permissions';

export async function getUser(): Promise<SessionUser | null> {
  return sessionUser((await cookies()).get(COOKIE_NAME)?.value);
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) throw new Error('UNAUTHORIZED');
  return user;
}

/**
 * Issue a fresh session after successful authentication. Any token already on
 * the request is destroyed first (session-fixation defense).
 */
export async function newSession(userId: string): Promise<void> {
  const jar = await cookies();
  const existing = jar.get(COOKIE_NAME)?.value;
  if (existing) await deleteSession(existing);
  const token = await createSession(userId);
  jar.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.SESSION_COOKIE_SECURE === 'true',
    sameSite: 'lax',
    path: '/',
    maxAge: ABSOLUTE_DAYS * 86400,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE_NAME)?.value;
  if (token) await deleteSession(token);
  jar.delete(COOKIE_NAME);
}

export async function assertSameOrigin(): Promise<void> {
  const origin = (await headers()).get('origin');
  if (!isAllowedOrigin(origin, process.env.APP_URL || 'http://localhost:3000')) throw new Error('INVALID_ORIGIN');
}
