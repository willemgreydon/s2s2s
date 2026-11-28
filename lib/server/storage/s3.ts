import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { MediaConfig } from './config';
import type { StorageAdapter, PutResult, ObjectHead, PutOptions } from './index';

// Production-capable S3-compatible adapter (Task D). Private bucket only.
// Immutability uses conditional creation (IfNoneMatch: '*') — supported by AWS S3
// and MinIO — so a committed object is never silently overwritten. We never trust
// a caller-supplied digest: the sha256 is computed over the bytes we actually
// send. Version ids are captured where the backend returns them, for immutable
// delivery. Uses the maintained AWS SDK v3 — no custom signing.
//
// shortcut: buffers each object in memory (bounded by MEDIA_MAX_UPLOAD_BYTES)
// before PutObject, to get a clean conditional create + exact digest. Upgrade to
// streaming multipart + a separate hashing pass when objects routinely exceed
// ~100 MiB (video at scale).
export class S3Storage implements StorageAdapter {
  readonly backend = 's3' as const;
  private client: S3Client;
  private bucket: string;
  private maxBytes: number;

  // `client` is injectable so adapter logic can be exercised against a fake
  // in-memory S3 in tests (a fake-storage test, NOT a real-S3 claim).
  constructor(cfg: MediaConfig, client?: S3Client) {
    if (!cfg.s3Bucket) throw new Error('storage/s3: MEDIA_S3_BUCKET required');
    this.bucket = cfg.s3Bucket;
    this.maxBytes = cfg.maxUploadBytes;
    this.client = client ?? new S3Client({
      region: cfg.s3Region,
      endpoint: cfg.s3Endpoint,
      forcePathStyle: cfg.s3ForcePathStyle,
      ...(cfg.s3AccessKeyId && cfg.s3SecretAccessKey
        ? { credentials: { accessKeyId: cfg.s3AccessKeyId, secretAccessKey: cfg.s3SecretAccessKey } }
        : {}),
    });
  }

  private async drain(body: Buffer | Readable, maxBytes: number): Promise<{ buf: Buffer; digest: string }> {
    const hash = createHash('sha256');
    if (Buffer.isBuffer(body)) {
      if (body.length > maxBytes) throw new Error(`storage/s3: object exceeds ${maxBytes} bytes`);
      hash.update(body);
      return { buf: body, digest: hash.digest('hex') };
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of body) {
      const chunk = c as Buffer;
      size += chunk.length;
      if (size > maxBytes) throw new Error(`storage/s3: object exceeds ${maxBytes} bytes`);
      hash.update(chunk); chunks.push(chunk);
    }
    return { buf: Buffer.concat(chunks), digest: hash.digest('hex') };
  }

  async putObject(key: string, body: Buffer | Readable, opts: PutOptions = {}): Promise<PutResult> {
    const { buf, digest } = await this.drain(body, opts.maxBytes ?? this.maxBytes);
    if (opts.expectedDigest && opts.expectedDigest !== digest)
      throw new Error('storage/s3: digest mismatch — bytes differ from expected');
    try {
      const res = await this.client.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: buf, ContentType: opts.contentType,
        ...(opts.exclusive === false ? {} : { IfNoneMatch: '*' }),
      }));
      return { backend: 's3', key, size: buf.length, digest, version: res.VersionId };
    } catch (e) {
      const name = (e as { name?: string }).name;
      // 412 PreconditionFailed => object already exists at this content-addressed
      // key. Identical bytes = idempotent dedup; a true conflict is surfaced.
      if (name === 'PreconditionFailed' || name === 'PreconditionFailedException') {
        if (await this.verifyObjectIntegrity(key, digest)) {
          const head = await this.headObject(key);
          return { backend: 's3', key, size: buf.length, digest, version: head?.version };
        }
        throw new Error('storage/s3: key exists with different bytes (immutable object conflict)');
      }
      throw e;
    }
  }

  async getObject(key: string): Promise<Buffer> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await (res.Body as { transformToByteArray(): Promise<Uint8Array> }).transformToByteArray());
  }

  async createReadStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const res = await this.client.send(new GetObjectCommand({
      Bucket: this.bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined,
    }));
    return res.Body as Readable;
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: res.ContentLength ?? 0, version: res.VersionId };
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name === 'NotFound' || name === 'NoSuchKey') return null;
      throw e;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async createSignedReadUrl(key: string, expiresSeconds: number): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: expiresSeconds });
  }

  async verifyObjectIntegrity(key: string, expectedDigest: string): Promise<boolean> {
    let stream: Readable;
    try { stream = await this.createReadStream(key); } catch { return false; }
    const hash = createHash('sha256');
    for await (const c of stream) hash.update(c as Buffer);
    return hash.digest('hex') === expectedDigest;
  }
}
