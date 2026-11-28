import type { Readable } from 'node:stream';
import { loadMediaConfig, type MediaConfig } from './config';
import { LocalStorage } from './local';
import { S3Storage } from './s3';

// ─────────────────────────────────────────────────────────────────────────────
// Storage abstraction (Task B). A small, typed contract over a local filesystem
// adapter (dev/test/single-host) and an S3-compatible adapter (production). The
// interface deliberately exposes NO unrestricted filesystem access, and client
// input never determines a raw storage path — keys are derived here from the
// workspace id and the content digest.
// ─────────────────────────────────────────────────────────────────────────────

export type StorageBackend = 'local' | 's3';

export type PutResult = {
  backend: StorageBackend;
  key: string;
  size: number;
  digest: string;        // sha256 computed over the bytes actually written
  version?: string;      // backend version id (S3) where immutable delivery needs it
};

export type ObjectHead = { size: number; version?: string };

export type PutOptions = {
  contentType?: string;
  /** Fail if an object already exists at this key (immutable commit). Default true. */
  exclusive?: boolean;
  /** Hard byte ceiling; writing more aborts and cleans up. */
  maxBytes?: number;
  /** Expected sha256; if given, a mismatch after writing aborts the commit. */
  expectedDigest?: string;
};

export interface StorageAdapter {
  readonly backend: StorageBackend;
  /** Commit bytes. Computes + returns the sha256 of exactly what was persisted (MEDIA-05). */
  putObject(key: string, body: Buffer | Readable, opts?: PutOptions): Promise<PutResult>;
  getObject(key: string): Promise<Buffer>;
  createReadStream(key: string, range?: { start: number; end: number }): Promise<Readable>;
  headObject(key: string): Promise<ObjectHead | null>;
  deleteObject(key: string): Promise<void>;
  /** A bounded, object-scoped HTTPS URL a provider can fetch. Not all backends support it. */
  createSignedReadUrl?(key: string, expiresSeconds: number): Promise<string>;
  /** Stream the stored bytes and re-hash; true iff the digest matches (MEDIA-04). */
  verifyObjectIntegrity(key: string, expectedDigest: string): Promise<boolean>;
}

// ── Key derivation — the ONLY place a storage key is minted ─────────────────────
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGEST = /^[a-f0-9]{64}$/;

/** Deterministic, workspace-scoped, content-addressed object key. No PII filenames. */
export function objectKey(workspaceId: string, digest: string): string {
  if (!UUID.test(workspaceId)) throw new Error('objectKey: invalid workspace id');
  if (!DIGEST.test(digest)) throw new Error('objectKey: invalid sha256 digest');
  return `workspaces/${workspaceId}/objects/sha256/${digest.slice(0, 2)}/${digest}`;
}

/** Quarantine key for an in-flight upload — a namespace separate from committed objects. */
export function quarantineKey(workspaceId: string, uploadId: string): string {
  if (!UUID.test(workspaceId)) throw new Error('quarantineKey: invalid workspace id');
  if (!UUID.test(uploadId)) throw new Error('quarantineKey: invalid upload id');
  return `workspaces/${workspaceId}/quarantine/${uploadId}`;
}

// ── Factory ─────────────────────────────────────────────────────────────────
let cached: { adapter: StorageAdapter; backend: StorageBackend } | undefined;

export function getStorage(config?: MediaConfig): StorageAdapter {
  const cfg = config ?? loadMediaConfig();
  if (cached && cached.backend === cfg.backend && !config) return cached.adapter;
  const adapter: StorageAdapter = cfg.backend === 's3' ? new S3Storage(cfg) : new LocalStorage(cfg);
  if (!config) cached = { adapter, backend: cfg.backend };
  return adapter;
}

/** Test-only: drop the memoized adapter. */
export function _resetStorage() { cached = undefined; }

export { loadMediaConfig } from './config';
export type { MediaConfig } from './config';
