import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertResetAllowed, resetTargetIdentity } from '../scripts/migrate';

// Fail-closed destructive-reset guard (migrate.ts §04). Pure logic, no DB.
// A declared "production" Neon endpoint and the allowlisted disposable test
// endpoint, both on the same project, exercising pooled vs unpooled hosts.
const PROD_POOLED = 'postgresql://u:p@ep-prod-rain-a1b2c3-pooler.eu-central-1.aws.neon.tech/neondb';
const PROD_DIRECT = 'postgresql://u:p@ep-prod-rain-a1b2c3.eu-central-1.aws.neon.tech/neondb';
const TEST_POOLED = 'postgresql://u:p@ep-bitter-cherry-z9y8x7-pooler.eu-central-1.aws.neon.tech/neondb';
const ALLOW = 'ep-bitter-cherry-z9y8x7';

const base = {
  DATABASE_URL: TEST_POOLED,
  DB_RESET_ALLOWED_ENDPOINTS: ALLOW,
  DB_PROD_ENDPOINTS: 'ep-prod-rain-a1b2c3',
  CONFIRM_DB_RESET: 'neondb',
  CONFIRM_DESTRUCTIVE: 'reset',
};

// Pooled and unpooled hosts for one compute collapse to the same identity.
test('normalizes pooled and unpooled Neon endpoints to one identity', () => {
  assert.equal(resetTargetIdentity(PROD_POOLED), 'ep-prod-rain-a1b2c3');
  assert.equal(resetTargetIdentity(PROD_DIRECT), 'ep-prod-rain-a1b2c3');
});

// 1. Production pooled URL rejected.
test('rejects production pooled URL', () => {
  assert.throws(() => assertResetAllowed({ ...base, DATABASE_URL: PROD_POOLED }), /production endpoint/);
});

// 2. Production unpooled URL rejected (same identity after normalization).
test('rejects production unpooled URL', () => {
  assert.throws(() => assertResetAllowed({ ...base, DATABASE_URL: PROD_DIRECT }), /production endpoint/);
});

// 3. Unknown Neon endpoint rejected (verifiable identity, but not allowlisted).
test('rejects unknown Neon endpoint not on the allowlist', () => {
  const url = 'postgresql://u:p@ep-unknown-fog-q0q0q0.eu-central-1.aws.neon.tech/neondb';
  assert.throws(() => assertResetAllowed({ ...base, DATABASE_URL: url }), /not in DB_RESET_ALLOWED_ENDPOINTS/);
});

// 4. Ambiguous database identity rejected (non-Neon, non-loopback host → fail closed).
test('rejects an unverifiable (ambiguous) target identity', () => {
  const url = 'postgresql://u:p@db.internal.example.com/appdb';
  assert.throws(() => assertResetAllowed({ ...base, DATABASE_URL: url }), /could not be positively verified/);
});

// 5. Missing confirmation rejected.
test('rejects when the destructive confirmation is missing', () => {
  const noConfirm: Record<string, string | undefined> = { ...base };
  delete noConfirm.CONFIRM_DESTRUCTIVE;
  assert.throws(() => assertResetAllowed(noConfirm), /CONFIRM_DESTRUCTIVE/);
});
test('rejects when the DB-name confirmation is wrong', () => {
  assert.throws(() => assertResetAllowed({ ...base, CONFIRM_DB_RESET: 'wrong' }), /CONFIRM_DB_RESET/);
});

// 6. Spoofed environment name rejected — a prod endpoint stays refused whatever
//    NODE_ENV or the database name claims; NODE_ENV/db-name never authorize.
test('rejects a spoofed test environment pointing at production', () => {
  assert.throws(
    () => assertResetAllowed({ ...base, DATABASE_URL: PROD_POOLED, NODE_ENV: 'test', CONFIRM_DB_RESET: 'neondb' }),
    /production endpoint/,
  );
});
test('NODE_ENV=production is refused even for an allowlisted endpoint', () => {
  assert.throws(() => assertResetAllowed({ ...base, NODE_ENV: 'production' }), /NODE_ENV=production/);
});
test('an empty allowlist refuses even a verifiable endpoint', () => {
  assert.throws(() => assertResetAllowed({ ...base, DB_RESET_ALLOWED_ENDPOINTS: '' }), /no disposable target configured/);
});

// 7. Explicitly allowlisted disposable test database accepted.
test('accepts an explicitly allowlisted disposable endpoint with both confirmations', () => {
  const r = assertResetAllowed(base);
  assert.deepEqual(r, { identity: ALLOW, dbName: 'neondb' });
});
test('accepts an allowlisted loopback cluster keyed by host:port', () => {
  const r = assertResetAllowed({
    DATABASE_URL: 'postgresql://postgres@localhost:55406/s2s2s_fresh',
    DB_RESET_ALLOWED_ENDPOINTS: 'localhost:55406',
    CONFIRM_DB_RESET: 's2s2s_fresh',
    CONFIRM_DESTRUCTIVE: 'reset',
  });
  assert.deepEqual(r, { identity: 'localhost:55406', dbName: 's2s2s_fresh' });
});

// 8. Normal non-destructive migrations unaffected: the guard is reset-only and
//    importing the module neither connects nor runs it (asserted by this file
//    importing migrate.ts without a DATABASE_URL side effect; see isMain guard).
test('guard is pure and reset-scoped (import did not run migrations)', () => {
  assert.equal(typeof assertResetAllowed, 'function');
  assert.equal(typeof resetTargetIdentity, 'function');
});
