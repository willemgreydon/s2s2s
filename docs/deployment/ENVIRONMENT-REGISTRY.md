# Environment Registry (Deployment Matrix)

Deployment-time view of environment variables across environments. The canonical,
code-verified inventory with descriptions lives in **`.env.example`** — this file adds
the per-environment required/configured matrix. **No secret values appear here.**

Legend — Required: ✅ required · ⬜ optional · 🔒 required only when the related feature
is enabled. Configured (Production): to be filled as values are added to Vercel.

## Core infrastructure

| Variable | Dev | Preview | Prod | Required | Configured (Prod) | Purpose |
|---|---|---|---|---|---|---|
| `DATABASE_URL` | ✅ | ✅ | ✅ | ✅ | ☐ | Managed Postgres connection (not a dev DB) |
| `APP_URL` | ✅ | ✅ | ✅ | ✅ | ☐ | Public origin; drives OAuth callback + cookie scope. Prod = `https://s2s2s.mitterbergerlab.at` |
| `ENCRYPTION_KEY` | ✅ | ✅ | ✅ | ✅ | ☐ | 64-hex; encrypts credentials. Never rotate in place |
| `SESSION_COOKIE_SECURE` | `false` | `true` | `true` | ✅ | ☐ | Must be `true` in production |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | ✅ | ⬜ | 🔒 | 🔒 | ☐ | Seeds first admin via `db:setup` |

## Runtime / safety

| Variable | Prod value | Required | Configured | Purpose |
|---|---|---|---|---|
| `PUBLISHING_ENABLED` | `false` (keep until verified) | ✅ | ☐ | Fail-closed live-posting gate |
| `TRUST_PROXY_HEADER` | `true` behind Vercel proxy | ⬜ | ☐ | Trust `x-forwarded-for` for throttling |
| `FOLDER_AUTO_IMPORT` | `false` on serverless | ⬜ | ☐ | Local folder watcher — **not serverless-compatible** |
| `ENCRYPTION_KEY_ID` / `ENCRYPTION_KEYS_PREVIOUS` | — | ⬜ | ☐ | Key rotation |

## Providers (keep empty until registered + approved)

| Variable | Required | Configured | Purpose |
|---|---|---|---|
| `META_CLIENT_ID` / `META_CLIENT_SECRET` | 🔒 | ☐ | Facebook Pages + Instagram |
| `META_GRAPH_VERSION` | ⬜ (`v27.0`) | ☐ | Graph API version |
| `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` | 🔒 | ☐ | LinkedIn **Personal** (`provider=linkedin`) member posting |
| `LINKEDIN_COMMUNITY_CLIENT_ID` / `LINKEDIN_COMMUNITY_CLIENT_SECRET` | 🔒 | ☐ | LinkedIn **Community** (`provider=linkedin_community`) — APPROVAL-GATED, inert until `implState`→`AVAILABLE` |
| `LINKEDIN_VERSION` | ⬜ (`202609`) | ☐ | LinkedIn version header (both apps) |

## Media infrastructure

| Variable | Prod value | Required | Configured | Purpose |
|---|---|---|---|---|
| `MEDIA_STORAGE_BACKEND` | `s3` | ✅ (prod) | ☐ | `local` is **refused** in production unless `MEDIA_ALLOW_LOCAL_IN_PROD=true` |
| `MEDIA_S3_ENDPOINT` / `_REGION` / `_BUCKET` | — | 🔒 (s3) | ☐ | Private S3-compatible bucket |
| `MEDIA_S3_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` | — | 🔒 (s3) | ☐ | S3 credentials |
| `MEDIA_S3_FORCE_PATH_STYLE` | — | ⬜ | ☐ | `true` for MinIO |
| `PUBLIC_MEDIA_BASE_URL` | — | 🔒 (Instagram) | ☐ | Public HTTPS base for provider media fetch |
| `MEDIA_SIGNED_URL_TTL` | `3600` | ⬜ | ☐ | Signed URL lifetime |
| `MEDIA_MAX_UPLOAD_BYTES` | `536870912` | ⬜ | ☐ | Upload ceiling |
| `MEDIA_WORKER_CONCURRENCY` | `1` | ⬜ | ☐ | Transform concurrency (worker host) |
| `MEDIA_GC_ENABLED` | `false` | ⬜ | ☐ | Reference-safe GC |

## Not consumed by code (do not set expecting effect)

TikTok/Snapchat/Threads/YouTube/Pinterest/X credentials, `AUTO_PUBLISH_IMPORTED`
(removed in Phase 03). See `.env.example` §90.
