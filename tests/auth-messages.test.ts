import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loginErrorMessage, ownerPasswordError, MIN_OWNER_PASSWORD_LENGTH } from '../lib/shared/auth';

test('loginErrorMessage distinguishes failure classes', () => {
  assert.equal(loginErrorMessage(401), 'Invalid email or password.');
  assert.match(loginErrorMessage(429), /Too many attempts/);
  // Regression: 5xx must NOT be masked as a credentials error (was the bug).
  const server = loginErrorMessage(503);
  assert.match(server, /temporarily unavailable/);
  assert.notEqual(server, loginErrorMessage(401));
  assert.notEqual(loginErrorMessage(500), loginErrorMessage(401));
  // Network failure (no response) is its own, distinct message.
  const network = loginErrorMessage(undefined);
  assert.match(network, /reach the server/);
  assert.notEqual(network, server);
});

test('loginErrorMessage never reveals account existence', () => {
  // 401 is the only credentials message and is identical regardless of email.
  assert.equal(loginErrorMessage(401), 'Invalid email or password.');
});

test('ownerPasswordError enforces the 20-char minimum', () => {
  assert.equal(MIN_OWNER_PASSWORD_LENGTH, 20);
  assert.match(ownerPasswordError('short')!, /at least 20/);
  assert.match(ownerPasswordError('x'.repeat(19))!, /at least 20/);
  assert.equal(ownerPasswordError('x'.repeat(20)), null);
  assert.equal(ownerPasswordError('a-long-enough-passphrase-with-entropy'), null);
});
