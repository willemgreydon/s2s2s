# Media Infrastructure (Phase 06)

One canonical media supply chain: untrusted bytes become **immutable, verified,
content-addressed objects**; every downstream consumer — private preview, provider
delivery, publication — resolves the *exact approved bytes* through one integrity
boundary. This document describes what is actually implemented.

## Storage architecture

- **Backends** (`lib/server/storage/`): a typed `StorageAdapter` contract over
  `LocalStorage` (dev / single-host, confined to one root, traversal- and
  symlink-safe, atomic exclusive hard-link commit) and `S3Storage` (production,
  S3-compatible; private bucket + signed reads).
- **Keys are derived, never client-supplied** (`objectKey`): `workspaces/<ws>/
  objects/sha256/<ab>/<digest>`. Client input never determines a storage path.
- **Config** (`lib/server/storage/config.ts`): validated once; S3 requires bucket
  + credentials; **production refuses `local` unless `MEDIA_ALLOW_LOCAL_IN_PROD=true`**
  (no silent ephemeral-disk fallback).

## Canonical ingestion (`lib/server/media/ingest.ts`)

Quarantine upload → full receipt → re-count → **inspect by bytes** → commit to
content-addressed storage (re-hash + assert) → transactional metadata. Identical
bytes in a workspace dedup to one physical object. Ordering is inspect → commit
bytes → write DB, so a crash leaves a GC-reclaimable orphan, never a half-trusted
object.

## Immutable media domain (`db/migrations/0006_media_infrastructure.sql`)

- `media_objects` — immutable verified byte sequences; a DB trigger forbids
  changing byte-defining columns and forbids un-tombstoning; `UNIQUE(workspace,
  digest)` dedup; `UNIQUE(workspace,id)` composite target for same-workspace FKs.
- `media_uploads` — the quarantine→commit lifecycle (declared mime/size are
  advisory only).
- `media_renditions` — derived objects with the canonical spec, `spec_digest`
  identity, impl version, and result object; idempotent per `(workspace, source,
  spec_digest)`.
- `media_processing_jobs` — durable lease-owned processing queue.
- `media_delivery_authorizations` — scoped, bounded provider-fetch grants.
- `assets.object_id` — the bridge from the editorial logical asset to an immutable
  object (legacy rows keep `storage_path` + `content_digest`, `object_id` NULL).

## Inspection (`lib/server/media/inspect.ts`)

Type is decided by magic bytes + decoder, never by declared MIME/extension.
Active content (SVG/HTML/XML) is rejected. Hostile-input bounds: images ≤50 MP /
≤12000px / ≤300 frames (sharp `limitInputPixels`); video ≤600 s / ≤4096px with a
probe timeout (ffprobe). MP4 vs MOV is disambiguated by ISO-BMFF `major_brand`.

## Rendition processing (`lib/server/media/renditions.ts`, `video.ts`)

- Images (sharp): `thumbnail` (≤320²) and `preview` (≤1280²) → webp, auto-orient
  baked, EXIF/GPS stripped.
- Video (ffmpeg, hardened: fixed arg arrays, `-nostdin`, `-protocol_whitelist
  file`, timeouts, temp-file source): `poster` (frame → image pipeline) and
  `mp4_720` (bounded H.264/AAC, duration-capped).
- Output flows through the **same verified ingestion** (re-hash, inspect,
  content-address, dedup) — a rendition's bytes are never less trusted than an
  original's. Source integrity is verified before any bytes are read.

## Processing worker (`lib/server/media/jobs.ts`, `worker/index.ts`)

Atomic `FOR UPDATE SKIP LOCKED` claim, fenced heartbeat/complete, stale-lease
recovery, bounded retry, single-flight via the idempotent rendition identity.
**Runs regardless of the publishing kill-switch** (local transforms, no provider
call). ffmpeg/ffprobe get a minimal env allowlist (no secrets/keys).

## Private delivery (`app/api/media/[id]`)

Authenticated workspace member + `content.read`; committed objects by derived key
only (never a quarantine/fs path); a rendition is resolvable only as a rendition
*of its source*; video supports HTTP range requests. Bytes are streamed through the
adapter; there is no fallback to a legacy/unsafe location.

## Provider delivery (`lib/server/media/delivery.ts`, `app/api/public/media/[id]`)

A `provider_fetch` grant is bound to one immutable object **+ a currently-executing
publication + its destination account**; the signed URL is an HMAC bearer derived
from `id + expiry` (never stored, never logged); the route re-hashes before
serving. A foreign object is impossible (the grant binds object+workspace at mint
and the join re-checks). **Issuing** a grant requires live publishing; **redeeming**
an already-issued grant requires only a valid signature within the bounded TTL and
no revocation — so a legitimate asynchronous provider fetch is not invalidated
merely because the worker lease ends.

## Publisher integration (`lib/server/publisher.ts`)

`revision_assets → assets.object_id → media_objects → storage`, verified and
**materialized once** into a controlled temp file the adapter dispatches (no
check-then-reopen TOCTOU). A missing / tombstoned / digest-mismatched canonical
object **BLOCKS** (`ASSET_INTEGRITY_FAILED`) — it never falls back to the mutable
`storage_path`. Legacy (`object_id` NULL) assets keep the equivalent read-once +
digest-assert path, never a weaker "the file exists" check. Instagram uses the
Task-N delivery grant (no raw public URL).

## Importer integration (`lib/server/importer.ts`)

Each imported file is inspected / bounded / hashed / committed to the object store;
the asset references `object_id` (`storage_path` is an `object://` sentinel). No
competing on-disk copy; changed bytes → new object → new revision → no inherited
approval.

## Legacy remediation (`lib/server/media/remediate.ts`, `scripts/remediate-media.ts`)

A guarded operator workflow (inspect / dry-run / commit). It binds a canonical
object to a legacy asset **only** when the current bytes provably match the
asset's historical `content_digest`. Missing/mismatched digest, unsafe path,
missing bytes, or unsupported format are reported and left untouched. It never
mutates a historical revision binding, never deletes a legacy file, and never
fabricates approval evidence. See `MEDIA-OPERATIONS.md`.

## Garbage collection (`lib/server/media/gc.ts`)

Reference-safe, two-stage tombstone → sweep, each re-checking references under a
row lock: an object is protected by an asset, a rendition (source or result), or a
live (non-revoked, unexpired) delivery grant. 24 h grace windows; **OFF unless
`MEDIA_GC_ENABLED=true`**.

## Security guarantees and limitations

- Verified type-by-bytes; active content rejected; decoder bounds enforced.
- Immutable, content-addressed objects; the exact bytes hashed are the exact bytes
  committed and served (no TOCTOU).
- Workspace isolation at the DB (composite FKs) and query layers; no cross-workspace
  digest oracle.
- No credential ever reaches a media URL, transform argument, or log; signed-URL
  generation is server-only.
- **Limitation:** real S3-compatible behavior is **unverified** in this environment
  (Docker/MinIO unavailable) and remains a production release gate. See
  `PHASE-06-REPORT.md` §F.
