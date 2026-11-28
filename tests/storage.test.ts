import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, symlink, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { LocalStorage } from '../lib/server/storage/local';
import { objectKey, quarantineKey } from '../lib/server/storage/index';
import type { MediaConfig } from '../lib/server/storage/config';

// Local filesystem storage adapter — real filesystem, isolated per-run temp root
// (no fixed paths; each test mints its own, so reruns never collide).
function cfg(root: string, maxBytes = 1024 * 1024): MediaConfig {
  return {
    backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false,
    maxUploadBytes: maxBytes, signedUrlTtlSeconds: 3600,
  };
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
async function withRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 's2s2s-store-'));
  try { return await fn(root); } finally { await rm(root, { recursive: true, force: true }); }
}

test('key derivation: content-addressed + rejects bad input', () => {
  const ws = randomUUID(); const digest = sha(Buffer.from('x'));
  assert.equal(objectKey(ws, digest), `workspaces/${ws}/objects/sha256/${digest.slice(0, 2)}/${digest}`);
  assert.throws(() => objectKey('not-a-uuid', digest));
  assert.throws(() => objectKey(ws, 'short'));
  assert.ok(quarantineKey(ws, randomUUID()).includes('/quarantine/'));
});

test('put then get returns exact bytes and a correct digest', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root));
  const bytes = Buffer.from('hello signal');
  const key = objectKey(randomUUID(), sha(bytes));
  const res = await s.putObject(key, bytes, { contentType: 'text/plain' });
  assert.equal(res.digest, sha(bytes));
  assert.equal(res.size, bytes.length);
  assert.deepEqual(await s.getObject(key), bytes);
  assert.equal((await s.headObject(key))?.size, bytes.length);
  assert.ok(await s.verifyObjectIntegrity(key, sha(bytes)));
  assert.ok(!(await s.verifyObjectIntegrity(key, sha(Buffer.from('other')))));
}));

test('streaming put is bounded by actual bytes received', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root, 8)); // 8-byte ceiling
  const key = objectKey(randomUUID(), sha(Buffer.from('0123456789')));
  await assert.rejects(s.putObject(key, Readable.from([Buffer.from('0123456789')])), /exceeds/);
  // the aborted write must leave no temp file behind
  const tmp = join(root, '.tmp');
  const leftover = await readdir(tmp).catch(() => []);
  assert.equal(leftover.length, 0, 'temp file cleaned up after aborted write');
}));

test('duplicate identical bytes is an idempotent commit (workspace dedup)', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root));
  const bytes = Buffer.from('dedupe me');
  const key = objectKey(randomUUID(), sha(bytes));
  const a = await s.putObject(key, bytes);
  const b = await s.putObject(key, bytes); // must not throw
  assert.equal(a.digest, b.digest);
}));

test('immutable object: different bytes at an existing key is refused', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root));
  const key = objectKey(randomUUID(), sha(Buffer.from('original')));
  await s.putObject(key, Buffer.from('original'));
  await assert.rejects(s.putObject(key, Buffer.from('tampered')), /immutable object conflict/);
}));

test('expectedDigest mismatch aborts the commit', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root));
  const key = objectKey(randomUUID(), sha(Buffer.from('a')));
  await assert.rejects(s.putObject(key, Buffer.from('a'), { expectedDigest: sha(Buffer.from('b')) }), /digest mismatch/);
  assert.equal(await s.headObject(key), null);
}));

test('path traversal and absolute keys are rejected', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root));
  await assert.rejects(s.getObject('../../etc/passwd'), /unsafe object key|escapes/);
  await assert.rejects(s.getObject('/etc/passwd'), /unsafe object key/);
  await assert.rejects(s.getObject('a/../../b'), /unsafe object key/);
}));

test('symlink at the object path is refused on read', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root));
  const outside = join(root, 'secret.txt');
  await writeFile(outside, 'TOP SECRET');
  const key = 'workspaces/' + randomUUID() + '/objects/sha256/aa/' + sha(Buffer.from('z'));
  // place a symlink where the object would live
  const { mkdir } = await import('node:fs/promises');
  const abs = join(root, key);
  await mkdir(join(abs, '..'), { recursive: true });
  await symlink(outside, abs);
  await assert.rejects(s.getObject(key), /refusing symlink/);
  assert.equal(await s.headObject(key), null, 'head does not follow a symlink');
}));

test('missing object: get throws, head returns null', () => withRoot(async root => {
  const s = new LocalStorage(cfg(root));
  const key = objectKey(randomUUID(), sha(Buffer.from('nope')));
  assert.equal(await s.headObject(key), null);
  await assert.rejects(s.getObject(key));
  assert.ok(!(await s.verifyObjectIntegrity(key, sha(Buffer.from('nope')))));
}));
