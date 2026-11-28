# Media Operations

Operator procedures for the Phase 06 media infrastructure. Companion to
`MEDIA-INFRASTRUCTURE.md` (architecture) and `.env.example` (configuration).

## Local development

```
MEDIA_STORAGE_BACKEND=local
MEDIA_LOCAL_ROOT=storage/media-objects      # persistent dir, NOT a temp mount
# ffmpeg + ffprobe on PATH; sharp installed with its platform binary
npm run worker        # processes rendition jobs (runs even with publishing disabled)
```

Upload / rendition / preview are exercised from the **Library** view in the app.
Run the media worker so requested renditions actually process.

## Production storage configuration

```
MEDIA_STORAGE_BACKEND=s3
MEDIA_S3_BUCKET=<private-bucket>            # MUST be private; delivery is signed-only
MEDIA_S3_REGION=<region>
MEDIA_S3_ACCESS_KEY_ID=…  MEDIA_S3_SECRET_ACCESS_KEY=…
MEDIA_S3_ENDPOINT=…                         # only for non-AWS / MinIO
MEDIA_S3_FORCE_PATH_STYLE=true              # MinIO
PUBLIC_MEDIA_BASE_URL=https://…            # provider-reachable HTTPS edge (signed URLs)
```

Production **refuses** `local` storage unless `MEDIA_ALLOW_LOCAL_IN_PROD=true`
(an explicit single-host persistent install). Never let production silently write
trusted media to ephemeral disk. ffmpeg/ffprobe and the sharp binary **must** exist
in the production runtime — this is a documented release gate, not a dev-only
dependency.

## Failed uploads

Honest validation feedback is returned to the client (`422` with a sanitized
reason). An upload that fails inspection leaves a `rejected` `media_uploads` row
(no object committed). To diagnose: inspect `media_uploads.reject_reason` for the
workspace. Common reasons: unrecognized/disallowed type, active content (SVG/HTML),
decoder bounds exceeded, exceeds `MEDIA_MAX_UPLOAD_BYTES`.

## Failed transformations

A failed rendition job retries with bounded backoff and then lands `failed` with a
sanitized `error_message` in `media_processing_jobs`. Re-requesting the same preset
makes an exhausted/canceled job runnable again (idempotent; no duplicate output).
Processing is safe to repeat — the source is immutable and output is
content-addressed.

## Missing objects

The publisher BLOCKS (`ASSET_INTEGRITY_FAILED`) if a canonical object is missing,
tombstoned, or digest-mismatched — it never falls back to `storage_path`, and makes
zero provider calls. Resolve by restoring the object bytes (from backup) or
re-ingesting and re-approving. A private-delivery request for a missing/non-committed
object returns `404`.

## Digest mismatch

A byte-level re-hash mismatch is treated as corruption/tampering and blocks
publication. Restore the correct bytes from backup or re-ingest. Never override the
digest check.

## Legacy remediation

```
npm run remediate-media                         # inspect (classify only, no changes)
npm run remediate-media -- --dry-run            # show what commit WOULD bind
npm run remediate-media -- --commit             # bind canonical objects (mutates)
npm run remediate-media -- --workspace <uuid>   # scope to one workspace
npm run remediate-media -- --root <dir>         # add an allowed legacy-file root
```

Only `--commit` mutates, and only by binding an immutable object to a legacy asset
whose current bytes **provably match** its historical digest. Verdicts:
`remediable` (bound), `missing_digest` / `digest_mismatch` / `missing_file` /
`unsafe_path` / `unsupported` (preserved, left blocked). For blocked assets with
uncertain provenance, re-ingest through the authenticated upload flow, which
requires renewed editorial approval — never force-authorize the current file.

## Delivery expiration

Provider-fetch grants expire after `MEDIA_SIGNED_URL_TTL` (default 1 h, max 7 d).
An expired or revoked grant resolves to `404`. A new grant is minted per execution;
raising the TTL for slow asynchronous provider fetches is the supported lever. Grant
redemption is independent of the issuing worker's lease — an in-flight provider
fetch is not killed when the worker lease ends.

## Worker recovery

The media worker recovers its own abandoned job leases on each loop
(`recoverStaleJobs`): an expired-lease job is simply made runnable again (safe,
idempotent). Run multiple workers for throughput; `FOR UPDATE SKIP LOCKED` + lease
fencing guarantee at-most-one owner per job.

## Safe garbage collection

GC is **OFF by default**. Enable with `MEDIA_GC_ENABLED=true` only after confirming
backups. It is reference-safe (protects objects referenced by assets, renditions,
or live delivery grants) and two-stage (tombstone, then physical delete after a
grace window), with a `FOR UPDATE` re-check that spares an object that became
referenced between scan and lock.

## Backup and restoration prerequisites

- Back up the **object store** (S3 bucket / local root) **and** the database
  together — an object row without its bytes, or bytes without the row, is a
  recovery hazard. Restore both to a consistent point.
- Objects are content-addressed, so re-ingesting identical bytes reproduces the same
  object (dedup) — but restore is the authoritative path; do not rely on
  re-ingestion to reconstruct history (it will not restore approvals or revision
  bindings).
- Production object-storage backup + restore verification is a **release gate**.
