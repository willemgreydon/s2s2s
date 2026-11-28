import { q } from './db';
import { sha256 } from './security';

// Bounded, predictable retry windows. A burst of failures locks the (account,
// source) pair for LOCK_MINUTES — always finite, so an attacker cannot turn
// throttling into a permanent account lockout (a DoS in its own right).
const WINDOW = '15 minutes';
const LOCK = '15 minutes';
const MAX_ATTEMPTS = 5;

/**
 * Identify the request source for throttling. Forwarded IP headers are trusted
 * ONLY when TRUST_PROXY_HEADER=true (the app sits behind a controlled reverse
 * proxy that overwrites x-forwarded-for). Otherwise every request buckets as
 * 'direct' — we never trust an attacker-supplied header. Document the proxy
 * assumption in deployment config.
 */
export function requestSource(h: Headers): string {
  if (process.env.TRUST_PROXY_HEADER === 'true') {
    const xff = h.get('x-forwarded-for');
    if (xff) return xff.split(',')[0].trim();
  }
  return 'direct';
}

export function throttleScope(email: string, source: string): string {
  return `${email.toLowerCase()}|${sha256(source)}`;
}

/** Throws THROTTLED while the scope is locked. Call before verifying credentials. */
export async function assertNotThrottled(scope: string): Promise<void> {
  const r = await q<{ locked_until: string | null }>(
    'SELECT locked_until FROM auth_attempts WHERE scope = $1',
    [scope]
  );
  const until = r.rows[0]?.locked_until;
  if (until && new Date(until).getTime() > Date.now()) throw new Error('THROTTLED');
}

/** Atomically record a failed attempt; locks the scope once MAX_ATTEMPTS is hit. */
export async function recordFailure(scope: string): Promise<void> {
  await q(
    `INSERT INTO auth_attempts(scope, attempts, window_start) VALUES ($1, 1, now())
     ON CONFLICT (scope) DO UPDATE SET
       attempts = CASE WHEN auth_attempts.window_start < now() - $2::interval THEN 1 ELSE auth_attempts.attempts + 1 END,
       window_start = CASE WHEN auth_attempts.window_start < now() - $2::interval THEN now() ELSE auth_attempts.window_start END,
       locked_until = CASE
         WHEN (CASE WHEN auth_attempts.window_start < now() - $2::interval THEN 1 ELSE auth_attempts.attempts + 1 END) >= $3
         THEN now() + $4::interval ELSE auth_attempts.locked_until END`,
    [scope, WINDOW, MAX_ATTEMPTS, LOCK]
  );
}

/** Clear throttle state on successful authentication. */
export async function clearThrottle(scope: string): Promise<void> {
  await q('DELETE FROM auth_attempts WHERE scope = $1', [scope]);
}

/** Opportunistic cleanup to bound storage growth (called from the worker loop). */
export async function cleanupAuthAttempts(): Promise<void> {
  await q(
    `DELETE FROM auth_attempts
      WHERE (locked_until IS NULL OR locked_until < now()) AND window_start < now() - $1::interval`,
    [WINDOW]
  );
}
