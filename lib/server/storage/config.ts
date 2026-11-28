import { z } from 'zod';

/**
 * Server-only media storage configuration. NEVER import from a client component:
 * it reads S3 credentials that must not enter a browser bundle. There are no
 * NEXT_PUBLIC_* values here — the browser only ever sees signed delivery URLs,
 * never a backend, endpoint or credential.
 *
 * Production safety (Task B): production MUST NOT silently fall back to an
 * ephemeral local filesystem. If MEDIA_STORAGE_BACKEND=s3 the S3 fields are
 * required; a misconfiguration fails clearly rather than writing trusted media
 * to a disk that disappears on the next deploy.
 */
const schema = z.object({
  backend: z.enum(['local', 's3']).default('local'),
  // Local adapter
  localRoot: z.string().default('storage/media-objects'),
  // S3-compatible adapter
  s3Endpoint: z.string().url().optional(),         // set for MinIO / non-AWS; omit for real AWS
  s3Region: z.string().default('us-east-1'),
  s3Bucket: z.string().optional(),
  s3AccessKeyId: z.string().optional(),
  s3SecretAccessKey: z.string().optional(),
  s3ForcePathStyle: z.boolean().default(false),    // MinIO needs path-style
  // Limits (bytes / seconds)
  maxUploadBytes: z.number().int().positive().default(512 * 1024 * 1024), // 512 MiB default ceiling
  signedUrlTtlSeconds: z.number().int().positive().max(7 * 24 * 3600).default(3600),
  // Production HTTPS requirement for provider-reachable delivery
  publicMediaBaseUrl: z.string().url().optional(),
});

export type MediaConfig = z.infer<typeof schema>;

const num = (v: string | undefined, d?: number) => (v === undefined || v === '' ? d : Number(v));

let cached: MediaConfig | undefined;

/** Load + validate media storage config once. Throws a clear, non-sensitive error. */
export function loadMediaConfig(): MediaConfig {
  if (cached) return cached;
  const parsed = schema.safeParse({
    backend: process.env.MEDIA_STORAGE_BACKEND,
    localRoot: process.env.MEDIA_LOCAL_ROOT,
    s3Endpoint: process.env.MEDIA_S3_ENDPOINT,
    s3Region: process.env.MEDIA_S3_REGION,
    s3Bucket: process.env.MEDIA_S3_BUCKET,
    s3AccessKeyId: process.env.MEDIA_S3_ACCESS_KEY_ID,
    s3SecretAccessKey: process.env.MEDIA_S3_SECRET_ACCESS_KEY,
    s3ForcePathStyle: process.env.MEDIA_S3_FORCE_PATH_STYLE === 'true',
    maxUploadBytes: num(process.env.MEDIA_MAX_UPLOAD_BYTES),
    signedUrlTtlSeconds: num(process.env.MEDIA_SIGNED_URL_TTL),
    publicMediaBaseUrl: process.env.PUBLIC_MEDIA_BASE_URL,
  });
  if (!parsed.success)
    throw new Error(`Invalid media storage config — ${parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const cfg = parsed.data;
  if (cfg.backend === 's3') {
    const missing = [
      ['MEDIA_S3_BUCKET', cfg.s3Bucket],
      ['MEDIA_S3_ACCESS_KEY_ID', cfg.s3AccessKeyId],
      ['MEDIA_S3_SECRET_ACCESS_KEY', cfg.s3SecretAccessKey],
    ].filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) throw new Error(`MEDIA_STORAGE_BACKEND=s3 requires: ${missing.join(', ')}`);
  }
  // Fail-closed against the "production wrote media to ephemeral local disk" trap.
  if (process.env.NODE_ENV === 'production' && cfg.backend === 'local' && process.env.MEDIA_ALLOW_LOCAL_IN_PROD !== 'true')
    throw new Error('Refusing local media storage in production. Configure MEDIA_STORAGE_BACKEND=s3, or set MEDIA_ALLOW_LOCAL_IN_PROD=true for an explicitly persistent single-host install.');
  cached = cfg;
  return cfg;
}

/** Test-only: drop the memoized config so a changed env is re-read. */
export function _resetMediaConfig() { cached = undefined; }
