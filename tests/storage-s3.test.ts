import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { S3Storage } from '../lib/server/storage/s3';
import { objectKey } from '../lib/server/storage/index';
import type { MediaConfig } from '../lib/server/storage/config';

// ── Two clearly-distinct layers (mandate Task D taxonomy) ───────────────────────
//  1. FAKE-STORAGE TEST: adapter logic against an in-memory S3 that honors the
//     real command/response shape (IfNoneMatch -> 412, VersionId, Range, 404).
//     This is NOT a claim that a real S3 backend behaves correctly.
//  2. REAL INTEGRATION TEST: runs only when S3_TEST_ENDPOINT is set (MinIO/AWS).
//     Unset here (no Docker, MinIO binary unavailable) => reported UNVERIFIED.

const cfg: MediaConfig = {
  backend: 's3', localRoot: 'x', s3Region: 'us-east-1', s3Bucket: 'test-bucket',
  s3ForcePathStyle: true, maxUploadBytes: 64, signedUrlTtlSeconds: 3600,
};
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

// Minimal in-memory S3 honoring the slice of the API the adapter uses.
function fakeClient() {
  const store = new Map<string, { body: Buffer; version: string }>();
  let counter = 0;
  const bodyFrom = (buf: Buffer) => {
    const r = Readable.from([buf]) as Readable & { transformToByteArray(): Promise<Uint8Array> };
    r.transformToByteArray = async () => new Uint8Array(buf);
    return r;
  };
  return {
    store,
    async send(cmd: { constructor: { name: string }; input: Record<string, unknown> }) {
      const i = cmd.input;
      const key = i.Key as string;
      switch (cmd.constructor.name) {
        case 'PutObjectCommand': {
          if (i.IfNoneMatch === '*' && store.has(key)) { const e = new Error('exists'); e.name = 'PreconditionFailed'; throw e; }
          const body = Buffer.isBuffer(i.Body) ? i.Body : Buffer.from(i.Body as Uint8Array);
          store.set(key, { body, version: String(++counter) });
          return { VersionId: String(counter) };
        }
        case 'GetObjectCommand': {
          const o = store.get(key); if (!o) { const e = new Error('nope'); e.name = 'NoSuchKey'; throw e; }
          const range = i.Range as string | undefined;
          if (range) { const [s, e] = range.replace('bytes=', '').split('-').map(Number); return { Body: bodyFrom(o.body.subarray(s, e + 1)) }; }
          return { Body: bodyFrom(o.body) };
        }
        case 'HeadObjectCommand': {
          const o = store.get(key); if (!o) { const e = new Error('nf'); e.name = 'NotFound'; throw e; }
          return { ContentLength: o.body.length, VersionId: o.version };
        }
        case 'DeleteObjectCommand': store.delete(key); return {};
        default: throw new Error('unexpected command ' + cmd.constructor.name);
      }
    },
  };
}

test('[fake] put returns exact digest + version; get round-trips', async () => {
  const fake = fakeClient();
  const s = new S3Storage(cfg, fake as never);
  const bytes = Buffer.from('signal to signal');
  const key = objectKey(randomUUID(), sha(bytes));
  const res = await s.putObject(key, bytes, { contentType: 'text/plain' });
  assert.equal(res.digest, sha(bytes));
  assert.equal(res.size, bytes.length);
  assert.ok(res.version, 'captures the backend version id');
  assert.deepEqual(await s.getObject(key), bytes);
  assert.equal((await s.headObject(key))?.size, bytes.length);
});

test('[fake] conditional create: identical bytes dedup, different bytes conflict', async () => {
  const fake = fakeClient();
  const s = new S3Storage(cfg, fake as never);
  const bytes = Buffer.from('once');
  const key = objectKey(randomUUID(), sha(bytes));
  await s.putObject(key, bytes);
  await s.putObject(key, bytes); // idempotent — identical bytes, must not throw
  // a different payload reusing the same key is an immutable conflict
  fake.store.set(key, { body: Buffer.from('tampered'), version: '9' });
  await assert.rejects(s.putObject(key, Buffer.from('different-same-key-attempt')), /immutable object conflict/);
});

test('[fake] byte ceiling aborts an oversized stream', async () => {
  const s = new S3Storage(cfg, fakeClient() as never); // maxUploadBytes 64
  const big = Buffer.alloc(100, 7);
  const key = objectKey(randomUUID(), sha(big));
  await assert.rejects(s.putObject(key, Readable.from([big])), /exceeds/);
});

test('[fake] range read + integrity + missing-object handling', async () => {
  const fake = fakeClient();
  const s = new S3Storage(cfg, fake as never);
  const bytes = Buffer.from('0123456789');
  const key = objectKey(randomUUID(), sha(bytes));
  await s.putObject(key, bytes);
  const stream = await s.createReadStream(key, { start: 2, end: 5 });
  const chunks: Buffer[] = []; for await (const c of stream) chunks.push(c as Buffer);
  assert.equal(Buffer.concat(chunks).toString(), '2345');
  assert.ok(await s.verifyObjectIntegrity(key, sha(bytes)));
  await s.deleteObject(key);
  assert.equal(await s.headObject(key), null);
  assert.ok(!(await s.verifyObjectIntegrity(key, sha(bytes))));
});

// Real S3-compatible integration — opt-in via env (MinIO/AWS). Skipped otherwise.
const REAL = process.env.S3_TEST_ENDPOINT && process.env.S3_TEST_BUCKET;
test('[real-s3] private create, read, signed url, delete', { skip: REAL ? false : 'set S3_TEST_ENDPOINT + S3_TEST_BUCKET (MinIO/AWS) to run' }, async () => {
  const realCfg: MediaConfig = {
    ...cfg, s3Endpoint: process.env.S3_TEST_ENDPOINT, s3Bucket: process.env.S3_TEST_BUCKET!,
    s3AccessKeyId: process.env.S3_TEST_ACCESS_KEY, s3SecretAccessKey: process.env.S3_TEST_SECRET_KEY,
    maxUploadBytes: 1024 * 1024,
  };
  const s = new S3Storage(realCfg);
  const bytes = Buffer.from('real-s3 ' + randomUUID());
  const key = objectKey(randomUUID(), sha(bytes));
  const res = await s.putObject(key, bytes);
  assert.equal(res.digest, sha(bytes));
  assert.deepEqual(await s.getObject(key), bytes);
  const url = await s.createSignedReadUrl!(key, 60);
  assert.ok(url.startsWith('http'));
  assert.ok(await s.verifyObjectIntegrity(key, sha(bytes)));
  await s.deleteObject(key);
  assert.equal(await s.headObject(key), null);
});
