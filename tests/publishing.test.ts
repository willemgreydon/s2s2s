import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishingEnabled, assertPublishingEnabled } from '../lib/server/env';
import { executePublication } from '../lib/server/publisher';

function withPublishing(value: string | undefined, fn: () => void | Promise<void>) {
  const prev = process.env.PUBLISHING_ENABLED;
  if (value === undefined) delete process.env.PUBLISHING_ENABLED; else process.env.PUBLISHING_ENABLED = value;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.PUBLISHING_ENABLED; else process.env.PUBLISHING_ENABLED = prev;
  }
}

test('publishing is disabled unless PUBLISHING_ENABLED is exactly "true"', () => {
  for (const v of [undefined, '', 'false', 'FALSE', 'True', '1', 'yes', 'on'])
    withPublishing(v, () => assert.equal(publishingEnabled(), false, `value ${JSON.stringify(v)} must stay disabled`));
  withPublishing('true', () => assert.equal(publishingEnabled(), true));
});

test('assertPublishingEnabled throws a clear error when disabled', () => {
  withPublishing(undefined, () => assert.throws(() => assertPublishingEnabled(), /PUBLISHING_DISABLED/));
  withPublishing('true', () => assert.doesNotThrow(() => assertPublishingEnabled()));
});

test('executePublication refuses before any DB/provider side effect when disabled', async () => {
  // The worker derives `enabled` from publishingEnabled(); with the kill-switch
  // off the engine must refuse before any DB read or provider call. No database
  // is configured here — if the gate did not fire first the call would fail
  // differently. It must reject with the gate error.
  await withPublishing(undefined, async () => {
    const deps = { workerId: 'test', leaseToken: '00000000-0000-0000-0000-000000000000', enabled: publishingEnabled() };
    await assert.rejects(executePublication('00000000-0000-0000-0000-000000000000', deps), /PUBLISHING_DISABLED/);
  });
});
