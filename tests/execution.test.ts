import { test } from 'node:test';
import assert from 'node:assert/strict';
import { disposition, retryPlan, MAX_ATTEMPTS } from '../lib/shared/execution';

// The core safety rule (EXEC-05/06): an executed-or-unknown outcome must NEVER
// become an automatic retry; only a proven non-execution of a repeatable op may.
test('disposition never auto-retries an executed or unknown outcome', () => {
  for (const code of ['RATE_LIMITED', 'PROVIDER_UNAVAILABLE', 'NETWORK_ERROR', 'TIMEOUT', 'RESPONSE_INVALID'] as const) {
    assert.equal(disposition(code, 'executed'), 'needs_reconcile', `${code}/executed must reconcile`);
    assert.equal(disposition(code, 'unknown'), 'needs_reconcile', `${code}/unknown must reconcile`);
    assert.equal(disposition(code, 'not_executed'), 'retry_wait', `${code}/not_executed may retry`);
  }
});

test('disposition routes terminal/block/auth categories correctly', () => {
  assert.equal(disposition('ASSET_INTEGRITY_FAILED', 'not_executed'), 'blocked');
  assert.equal(disposition('APPROVAL_INVALID', 'not_executed'), 'blocked');
  assert.equal(disposition('AUTHORIZATION_REQUIRED', 'not_executed'), 'needs_reauth');
  assert.equal(disposition('VALIDATION_FAILED', 'not_executed'), 'failed');
  assert.equal(disposition('UNSUPPORTED_CAPABILITY', 'not_executed'), 'failed');
  assert.equal(disposition('OPERATION_AMBIGUOUS', 'unknown'), 'needs_reconcile');
});

test('retryPlan is bounded, exhausts at MAX_ATTEMPTS, and honours retry-after floor', () => {
  const now = 1_000_000;
  assert.equal(retryPlan(MAX_ATTEMPTS, { now }).retry, false, 'exhausted at the cap');
  const p1 = retryPlan(1, { now, rng: () => 0 });
  assert.ok(p1.retry && p1.nextAt! - now >= 5000, 'first retry waits at least the base');
  // bounded: even deep attempts never exceed the 5-min cap + 20% jitter
  const deep = retryPlan(4, { now, rng: () => 1 });
  assert.ok(deep.nextAt! - now <= 300_000 * 1.2, 'backoff stays capped');
  // provider retry-after acts as a floor
  const floored = retryPlan(1, { now, rng: () => 0, retryAfterMs: 120_000 });
  assert.equal(floored.nextAt, now + 120_000, 'retry-after is respected as a floor');
});
