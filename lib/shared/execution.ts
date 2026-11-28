// Publishing execution taxonomy and policy — PURE (no I/O, no DB, no secrets),
// so it is unit-testable and shared by the worker engine, the reconciliation
// path and the deterministic fake provider. The one job here is to turn a
// provider/execution failure into a SAFE disposition: an uncertain external
// outcome must never become an automatic retry (EXEC-05/06).

/** Did the external side effect happen? The adapter asserts this, never guesses. */
export type Certainty = 'executed' | 'not_executed' | 'unknown';

/** Machine-readable failure categories (replaces error-message matching). */
export type FailureCode =
  | 'VALIDATION_FAILED'        // artifact can never be published as-is (terminal)
  | 'APPROVAL_INVALID'         // approval revoked/missing at preflight (block)
  | 'ASSET_INTEGRITY_FAILED'   // digest missing/invalid/mismatch (block)
  | 'AUTHORIZATION_REQUIRED'   // token expired/invalid → reconnect
  | 'RATE_LIMITED'             // provider asked us to back off
  | 'PROVIDER_UNAVAILABLE'     // 5xx / provider outage
  | 'NETWORK_ERROR'            // connection reset/refused before a response
  | 'TIMEOUT'                  // no response in time (certainty decides safety)
  | 'RESPONSE_INVALID'         // provider replied without usable receipt
  | 'OPERATION_AMBIGUOUS'      // may or may not have published
  | 'LEASE_LOST'              // ownership expired/superseded mid-flight
  | 'CANCELED'                 // canceled before dispatch
  | 'UNSUPPORTED_CAPABILITY'   // provider/adapter can't do this (terminal)
  | 'INTERNAL_ERROR';

/** The execution state a failure resolves to. `retry_wait` is the ONLY path that
 *  re-runs automatically, and it is reachable only from a proven non-execution. */
export type Disposition =
  | 'retry_wait' | 'needs_reconcile' | 'failed' | 'needs_reauth' | 'blocked';

/**
 * The central safety rule. Automatic retry is permitted ONLY when non-execution
 * is established (certainty === 'not_executed') and the failure is inherently
 * repeatable. Anything executed-or-unknown goes to reconciliation — never a
 * blind replay (EXEC-06). Terminal/validation/auth/integrity get their own
 * non-runnable states.
 */
export function disposition(code: FailureCode, certainty: Certainty): Disposition {
  switch (code) {
    case 'ASSET_INTEGRITY_FAILED':
    case 'APPROVAL_INVALID':
      return 'blocked';
    case 'AUTHORIZATION_REQUIRED':
      return 'needs_reauth';
    case 'VALIDATION_FAILED':
    case 'UNSUPPORTED_CAPABILITY':
      return 'failed';
    case 'CANCELED':
      return 'needs_reconcile'; // canceled after dispatch began: preserve uncertainty
  }
  // Transport/provider failures: safety is decided by certainty, not HTTP class.
  if (certainty === 'executed' || certainty === 'unknown') return 'needs_reconcile';
  // certainty === 'not_executed' — provably safe to repeat.
  switch (code) {
    case 'RATE_LIMITED':
    case 'PROVIDER_UNAVAILABLE':
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
    case 'RESPONSE_INVALID':
      return 'retry_wait';
    default:
      return 'needs_reconcile';
  }
}

export const MAX_ATTEMPTS = 5;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 300_000; // 5 min

/**
 * Bounded exponential backoff with bounded jitter and an optional provider
 * `retry-after` floor. Returns a persistent next-attempt time (never an
 * in-memory timer — the DB is the scheduler, so retries survive restarts).
 * `rng` is injectable for deterministic tests.
 */
export function retryPlan(
  attemptNo: number,
  opts: { retryAfterMs?: number; now?: number; rng?: () => number } = {},
): { retry: boolean; nextAt?: number } {
  if (attemptNo >= MAX_ATTEMPTS) return { retry: false };
  const now = opts.now ?? Date.now();
  const rng = opts.rng ?? Math.random;
  const base = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (attemptNo - 1));
  const jitter = base * 0.2 * rng(); // 0–20% spread → no synchronized retry storm
  const delay = Math.max(opts.retryAfterMs ?? 0, base + jitter);
  return { retry: true, nextAt: now + delay };
}
