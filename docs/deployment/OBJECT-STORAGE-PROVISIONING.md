# Object storage provisioning — Cloudflare R2 (production)

Status: **procedure prepared, resource NOT created** (awaiting owner approval).
Preferred provider: **Cloudflare R2** (S3-compatible, free tier, no egress fees).

## Why R2 is compatible (verified against this codebase)

The S3 backend (`lib/server/storage/s3.ts`, config in `storage/config.ts`) reads
`endpoint`, `region`, `forcePathStyle` from env, so R2 works with **configuration
only — no code change**:

| `.env` variable | R2 value |
|---|---|
| `MEDIA_STORAGE_BACKEND` | `s3` |
| `MEDIA_S3_ENDPOINT` | `https://<accountid>.r2.cloudflarestorage.com` |
| `MEDIA_S3_REGION` | `auto` |
| `MEDIA_S3_BUCKET` | `s2s2s-media` (PRIVATE) |
| `MEDIA_S3_ACCESS_KEY_ID` | R2 API token access key |
| `MEDIA_S3_SECRET_ACCESS_KEY` | R2 API token secret |
| `MEDIA_S3_FORCE_PATH_STYLE` | `true` |

Delivery is only via the **signed, bounded** URLs this app mints (AWS SDK v3
presigner, endpoint-agnostic — works against R2). The bucket is never public.

## Requirements mapped to configuration

- **Private bucket** — do not attach a public `r2.dev` domain or custom public hostname.
- **EU jurisdiction** — set the bucket location hint to **EU** at creation.
- **Least-privilege credential** — an R2 API token scoped to **this one bucket**, Object Read & Write only.
- **Workspace-scoped keys / content-addressing** — already enforced by the app’s key scheme.
- **Signed URLs** — `MEDIA_SIGNED_URL_TTL` (default 3600s, max 7 days).
- **Content-type & size validation** — enforced by the app (`MEDIA_MAX_UPLOAD_BYTES`, hard 5 GiB ceiling).
- **Lifecycle / retention** — add an R2 lifecycle rule to expire incomplete multipart uploads; media GC is app-side (`MEDIA_GC_ENABLED`, two-stage tombstone→sweep).
- **Secure deletion** — app GC removes orphaned objects; provider-fetch delivery uses `PUBLIC_MEDIA_BASE_URL` (the bucket’s signed-URL base), not a public bucket.

## Provisioning procedure (run only after approval)

1. Create R2 bucket `s2s2s-media`, location hint **EU**, **not** public.
2. Create a scoped R2 API token (this bucket, Object R/W). Capture the S3 keys.
3. Set `MEDIA_*` vars above + `PUBLIC_MEDIA_BASE_URL` in Vercel **Production**.
4. Run the env-gated storage test against a **throwaway** bucket to confirm round-trip:
   `S3_TEST_ENDPOINT=… S3_TEST_BUCKET=… S3_TEST_ACCESS_KEY=… S3_TEST_SECRET_KEY=… npm test`
5. Redeploy production.

## Do NOT

- Make the bucket or any object publicly listable/readable.
- Reuse an account-wide R2 token; scope to the single bucket.
- Provision a paid plan without a second approval.
