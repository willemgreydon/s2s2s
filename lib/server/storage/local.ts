import { createHash } from 'node:crypto';
import { createReadStream as fsCreateReadStream, createWriteStream } from 'node:fs';
import { mkdir, lstat, unlink, link, readFile, rename } from 'node:fs/promises';
import { resolve, join, sep, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import type { MediaConfig } from './config';
import type { StorageAdapter, PutResult, ObjectHead, PutOptions } from './index';

// Secure local filesystem adapter (Task C). All access is confined to a single
// configured root. Keys are derived internally (see objectKey), but this adapter
// still defends in depth: it rejects traversal, refuses to read through symlinks,
// commits atomically via a hard link (exclusive creation), and bounds every write
// by actual bytes received rather than any declared length.
export class LocalStorage implements StorageAdapter {
  readonly backend = 'local' as const;
  private root: string;
  private tmpDir: string;
  private maxBytes: number;

  constructor(cfg: MediaConfig) {
    this.root = resolve(cfg.localRoot);
    this.tmpDir = join(this.root, '.tmp');
    this.maxBytes = cfg.maxUploadBytes;
  }

  /** Resolve a key to an absolute path proven to be inside the storage root. */
  private pathFor(key: string): string {
    if (!key || key.startsWith('/') || key.includes('\0') || key.split('/').some(s => s === '..'))
      throw new Error('storage/local: unsafe object key');
    const p = resolve(this.root, key);
    if (p !== this.root && !p.startsWith(this.root + sep)) throw new Error('storage/local: key escapes storage root');
    return p;
  }

  /** Refuse to operate on a path that is (or passes through) a symlink. */
  private async assertNotSymlink(p: string): Promise<void> {
    try { if ((await lstat(p)).isSymbolicLink()) throw new Error('storage/local: refusing symlink'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }

  async putObject(key: string, body: Buffer | Readable, opts: PutOptions = {}): Promise<PutResult> {
    const target = this.pathFor(key);
    const maxBytes = opts.maxBytes ?? this.maxBytes;
    await mkdir(this.tmpDir, { recursive: true });
    const tmp = join(this.tmpDir, randomUUID());
    const hash = createHash('sha256');
    let size = 0;
    const source = Buffer.isBuffer(body) ? Readable.from(body) : body;
    // Count + hash exactly what is persisted (MEDIA-05); abort if it exceeds the ceiling.
    const meter = new Readable({ read() {} });
    source.on('data', (chunk: Buffer) => {
      size += chunk.length; hash.update(chunk);
      if (size > maxBytes) { source.destroy(new Error(`storage/local: object exceeds ${maxBytes} bytes`)); return; }
      meter.push(chunk);
    });
    source.on('end', () => meter.push(null));
    source.on('error', e => meter.destroy(e));
    try {
      await pipeline(meter, createWriteStream(tmp, { flags: 'wx' }));
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }
    const digest = hash.digest('hex');
    if (opts.expectedDigest && opts.expectedDigest !== digest) {
      await unlink(tmp).catch(() => {});
      throw new Error('storage/local: digest mismatch — committed bytes differ from expected');
    }
    await mkdir(dirname(target), { recursive: true });
    await this.assertNotSymlink(target);
    try {
      // Atomic exclusive create: link() fails EEXIST without overwriting (MEDIA-03).
      await link(tmp, target);
      await unlink(tmp).catch(() => {});
    } catch (e) {
      await unlink(tmp).catch(() => {});
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
        // Content-addressed key already present. If exclusive, treat identical
        // bytes as an idempotent commit (dedup); a real digest conflict throws.
        if (opts.exclusive === false) { await unlink(target).catch(() => {}); await rename(tmp, target).catch(() => {}); }
        else if (!(await this.verifyObjectIntegrity(key, digest)))
          throw new Error('storage/local: key exists with different bytes (immutable object conflict)');
      } else throw e;
    }
    return { backend: 'local', key, size, digest };
  }

  async getObject(key: string): Promise<Buffer> {
    const p = this.pathFor(key);
    await this.assertNotSymlink(p);
    return readFile(p);
  }

  async createReadStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const p = this.pathFor(key);
    await this.assertNotSymlink(p);
    return fsCreateReadStream(p, range ? { start: range.start, end: range.end } : undefined);
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    const p = this.pathFor(key);
    try {
      const st = await lstat(p);
      if (st.isSymbolicLink() || !st.isFile()) return null;
      return { size: st.size };
    } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  }

  async deleteObject(key: string): Promise<void> {
    const p = this.pathFor(key);
    await this.assertNotSymlink(p);
    await unlink(p).catch(e => { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; });
  }

  async verifyObjectIntegrity(key: string, expectedDigest: string): Promise<boolean> {
    let stream: Readable;
    try { stream = await this.createReadStream(key); } catch { return false; }
    const hash = createHash('sha256');
    try { await pipeline(stream, async function (s) { for await (const c of s) hash.update(c as Buffer); }); }
    catch { return false; }
    return hash.digest('hex') === expectedDigest;
  }
}
