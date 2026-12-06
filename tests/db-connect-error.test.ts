import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDbConnectError } from '../lib/server/db';

test('isDbConnectError: identifies infrastructure-level connection failures', () => {
  const cases: [string, boolean][] = [
    ['Connection terminated due to connection timeout', true],
    ['connect ECONNREFUSED 127.0.0.1:5432', true],
    ['getaddrinfo ENOTFOUND db.example.com', true],
    ['connect ETIMEDOUT', true],
    ['connection timeout expired', true],
    ['SSL connection has been closed unexpectedly', true],
    ['channel_binding negotiation failed', true],
    // Query/logic errors — NOT infrastructure
    ['syntax error at or near "SELEC"', false],
    ['null value in column violates not-null constraint', false],
    ['duplicate key value violates unique constraint', false],
    ['UNAUTHORIZED', false],
    ['FORBIDDEN', false],
    ['invalid input syntax for type uuid', false],
  ];
  for (const [msg, expected] of cases) {
    assert.equal(isDbConnectError(new Error(msg)), expected, `msg: ${msg}`);
  }
});

test('isDbConnectError: returns false for non-Error values', () => {
  assert.equal(isDbConnectError(null), false);
  assert.equal(isDbConnectError(undefined), false);
  assert.equal(isDbConnectError('Connection terminated'), false);
  assert.equal(isDbConnectError(42), false);
});

test('isDbConnectError: does not classify auth/query errors as infrastructure', () => {
  // These must remain 500/401 so security errors are never masked as 503.
  assert.equal(isDbConnectError(new Error('UNAUTHORIZED')), false);
  assert.equal(isDbConnectError(new Error('password authentication failed')), false);
});
