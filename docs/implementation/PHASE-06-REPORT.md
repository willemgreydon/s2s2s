# Phase 06 — Media Infrastructure — Completion Report

**Date:** 2026-11-28 · **Branch:** `phase-06-media-infrastructure` · **Status:** engineering-complete (environmental release gates carried forward, do not block Phase 07).

All DB/runtime checks ran against throwaway local PostgreSQL clusters (no Docker).
Zero real provider traffic. Publishing kill-switch intact throughout.

---

## A. Executive result

**Phase 06 is engineering-complete.** One canonical media architecture is
authoritative for import, publish and delivery; immutable publication bytes are
verified end-to-end; legacy assets are handled safely; a usable media experience
ships in the dashboard and is verified in a real browser. The only unmet items are
**environmental release gates** (real S3-compatible behavior, Docker Compose,
production backup/restore) — infrastructure verification, not incomplete
implementation — explicitly permitted to carry forward.

## B. Remaining functionality delivered (this closure)

- **Task P — legacy remediation** (`lib/server/media/remediate.ts`,
  `scripts/remediate-media.ts`): inspect / dry-run / commit; binds a canonical
  object only when current bytes provably match the historical digest; preserves
  and blocks uncertain assets; never mutates revision bindings, deletes legacy
  files, or fabricates approvals. **8 integration tests pass.**
- **Task S/T — media experience**: `GET/POST /api/media` (list + upload),
  `POST /api/media/[id]` (rendition request), authenticated byte delivery; the
  dashboard **Library** view now uploads, lists, previews (authorized img/video),
  requests renditions, shows **honest** processing status (actual stage, never a
  fake %), and previews completed results — reusing the existing design system,
  with keyboard-accessible controls, `role=status`/`role=alert` messaging, and
  workspace isolation on switch.
- **Task U — browser verification**: Playwright chromium smoke suite
  (`tests/e2e/`) against an isolated app + media worker + disposable DB. **2 specs
  pass.** Found and fixed a real defect (rendition result objects leaking into the
  primary listing).
- **Task Y — bounded performance** (`scripts/perf-media.ts`): real local numbers
  recorded (§E), explicitly not SLAs.
- **Task Z — deployment config**: `.env.example` extended with the full media
  surface; `MEDIA-OPERATIONS.md` + `MEDIA-INFRASTRUCTURE.md` written; native
  dependency (ffmpeg/ffprobe/sharp) and private-bucket requirements documented;
  production local-storage fallback refused.

## C. Application security verification (inspected in integrated code)

- **Legacy fallback (§4A):** the `object_id`-NULL path in `verifyAndMaterialize`
  requires a valid pinned digest and re-hashes the bytes against it
  (`materializeAndVerify`); no digest or a mismatch → `ASSET_INTEGRITY_FAILED`
  blocks. No unverified legacy asset can reach a provider — **fail-closed, equivalent
  byte-integrity guarantee.**
- **Permissions (§4B):** the canonical Phase-02 matrix has **no `media.read`** —
  media is content, gated by `content.read`, applied consistently across listing,
  direct retrieval and rendition retrieval. A new negative regression
  (`tests/media-authz.integration.ts`, 3 tests) proves a non-member / wrong-workspace
  request is denied and that retrieval and renditions cannot cross a workspace
  boundary.
- **Provider delivery (§4C):** grant bound to workspace + object + executing
  publication + account; bounded TTL; HMAC bearer never stored/logged; re-hash on
  serve; foreign object impossible (join re-check). **Issue-authority** (live
  publishing) is distinct from **redeem-authority** (valid signature within TTL, not
  revoked) — an async provider fetch survives the worker lease ending. Verified by
  `tests/media-delivery.integration.ts` (8 tests).
- **Garbage collection (§4D):** `UNREFERENCED` covers assets, renditions (source +
  result) and live delivery grants; two-stage tombstone→sweep with grace and a
  `FOR UPDATE` re-check closes the scan→delete race; OFF by default. Verified by
  `tests/media-gc.integration.ts` (4 tests).

## D. Media invariant matrix (MEDIA-01 … MEDIA-15)

| # | Invariant | Enforcement boundary | Evidence | Verdict |
|---|-----------|----------------------|----------|---------|
| 01 | Type decided by bytes, not declared MIME/extension; active content rejected | `inspect.ts` sniff + decoder; `looksActive` | `media-inspect.test.ts`; upload 422 in `media.e2e` | **PASS** |
| 02 | Quarantine → receipt → re-count → hash → inspect → commit | `ingest.ts`, `media_uploads` lifecycle | `media-ingest.integration.ts` | **PASS** |
| 03 | Committed objects immutable; no un-tombstone | DB trigger `media_objects_immutable` | `media-ingest`/schema tests | **PASS** |
| 04 | Workspace-scoped content-addressed dedup; no cross-ws digest oracle | `UNIQUE(workspace,digest)`; `loadObject` scoping | `media-authz`, `media-ingest` | **PASS** |
| 05 | Exact bytes hashed = committed = served (no TOCTOU) | `storage.putObject` re-hash; `materializeAndVerify` | `media-e2e`, `storage.test.ts` | **PASS** |
| 06 | Renditions derived, same-workspace, idempotent per spec_digest | `media_renditions` FKs + UNIQUE; `reserveRendition` | `media-renditions`, `media-video-renditions` | **PASS** |
| 07 | Durable, lease-owned, single-flight, bounded-retry processing; no provider call; kill-switch-independent | `jobs.ts`, `worker/index.ts` | `media-jobs.integration.ts`; worker boot (§E) | **PASS** |
| 08 | Private delivery = member + content.read; committed-by-derived-key only | `app/api/media/[id]`; `loadObject`/`loadRenditionObject` | `media-authz`, `media.e2e` | **PASS** |
| 09 | Provider grant bound to object+publication+account; HMAC bearer; revocable/bounded; issue≠redeem | `delivery.ts`, `app/api/public/media/[id]` | `media-delivery.integration.ts` | **PASS** |
| 10 | Decoder hostile-input bounds (pixels/dims/frames; duration/dims/timeout) | `IMAGE_LIMITS`/`VIDEO_LIMITS` in `inspect.ts` | `media-inspect.test.ts` | **PASS** |
| 11 | Media subprocesses get a minimal env allowlist; no shell; fixed args | `MEDIA_ENV`, `execFile`, ffmpeg arg arrays | code inspection; `media-video-renditions` | **PASS** |
| 12 | Write ordering inspect→commit bytes→DB; crash → GC-reclaimable orphan | `ingest.ts` ordering; `gc.ts` | `media-ingest`, `media-gc` | **PASS** |
| 13 | Publisher resolves exact approved bytes; blocks on missing/tombstoned/mismatch; no storage_path fallback; legacy held to same guarantee | `publisher.ts verifyAndMaterialize` | `media-e2e.integration.ts` (4 cases) | **PASS** |
| 14 | Reference-safe two-stage GC, grace + FOR UPDATE; OFF by default | `gc.ts`; `MEDIA_GC_ENABLED` | `media-gc.integration.ts` | **PASS** |
| 15 | Legacy remediation binds only on provable digest match; preserves/blocks uncertain; no history mutation/deletion/approval fabrication | `remediate.ts`, `scripts/remediate-media.ts` | `media-remediate.integration.ts` (8 cases) | **PASS** |
| — | **Production S3-compatible storage behavior** | `S3Storage` + bucket/CDN | env-gated `storage-s3.test.ts`; Docker/MinIO unavailable | **UNVERIFIED (release gate)** |

The production-storage row is deliberately **not** PASS: no real S3-compatible
endpoint was exercised in this environment.

### Canonical import→publication regression (§9 reproduction, `media-e2e.integration.ts`)

All four cases **pass**, covering the required sequence: original media A imported →
immutable object A committed → revision/variant approved → publication scheduled →
source replaced with B → new object/revision created (no inherited approval) →
**the scheduled publication still dispatches exactly bytes A**; corruption and
tombstone of the canonical object **block execution with zero provider calls**; a
foreign-workspace object cannot be referenced (composite FK). No unsafe legacy
fallback.

## E. Verification matrix (exact)

| Check | Command | Result |
|-------|---------|--------|
| Typecheck | `npm run typecheck` | **0 errors** |
| Lint | `npm run lint` | **0 errors**, 6 warnings (≤ 7 pre-existing; none introduced net) |
| Unit | `npm test` | **60 tests, 59 pass, 1 skipped** (env-gated S3 `storage-s3.test.ts`), 0 fail |
| Integration | `npm run test:integration` (PG :55406 `s2s2s_fresh`, `ENCRYPTION_KEY` set) | **107 pass / 0 fail / 0 skipped** (was 96; +8 remediation, +3 media authz) |
| Build | `npm run build` | **PASS** — 29 app routes incl. `/api/media`, `/api/media/[id]`, `/api/public/media/[id]` |
| Browser smoke | `npm run test:e2e` (chromium, isolated app + worker + disposable `s2s2s_e2e`) | **2 specs pass** (channels, media) |
| Legacy remediation | `tests/media-remediate.integration.ts` | **8 pass** |
| Media authz (negative) | `tests/media-authz.integration.ts` | **3 pass** |
| Image processing | `tests/media-renditions.integration.ts` + `media-process.test.ts` | pass (within the above) |
| Video processing | `tests/media-video-renditions.integration.ts` | pass (within the above) |
| Migration | `node … scripts/migrate.ts` on migrated DB | **idempotent** ("already up to date"); fresh apply = 6 migrations |
| Worker startup (fail-closed) | `node … worker/index.ts` (PUBLISHING unset) | "Publishing **DISABLED** (fail-closed; no claim, no recovery, no provider call)" |
| Worker startup (enabled) | `node … worker/index.ts` PUBLISHING_ENABLED=true | "Publishing **ENABLED**" |

**Bounded performance (local, NOT SLAs; node 24, darwin/arm64, 10 cpus, sharp 0.35.5):**
small-image ingest ~8 ms; hi-res (6000×4000) ingest ~5 ms; hi-res→preview webp ~48 ms;
4× concurrent equal renditions coalesce to **1** object (~23 ms); 3 s/480p video
inspect+ingest ~37 ms; video→poster ~60 ms; video→mp4_720 transcode ~95 ms.
Limits: images ≤50 MP/≤12000px, video ≤600 s/≤4096px. Expensive transforms run on
the separate media job worker and never consume publication-worker capacity.

**Unexecuted / environment-gated:** real S3-compatible endpoint (`storage-s3.test.ts`
skipped — Docker daemon down, MinIO binary absent, ports 9000/9001 closed, confirmed
in prior cycles; not re-checked per directive); remote GitHub Actions CI; Docker
Compose; production backup/restore.

## F. Environmental release gates (unresolved verification only)

- **Real S3-compatible storage behavior** — mandatory before production media.
- **Production backup + restore verification** (object store + DB consistently).
- **Docker Compose / remote CI** run in a real CI environment.
- **Native runtime** (ffmpeg/ffprobe + sharp binary) provisioned in the production
  image — documented; not yet baked into a container (no Dockerfile in repo).
- Carried from earlier phases: **MFA**, strict nonce-based CSP, provider app
  approval / granted-permission + real-account eligibility / live publication.

These are infrastructure gates; none reflects incomplete media implementation, and
per the directive they do not block advancement to Phase 07.

## G. Git

- Branch: `phase-06-media-infrastructure` (all prior commits preserved; history not
  rewritten; not pushed).
- Final working tree: see the closure commit; temporary E2E artifacts
  (`test-results/`, `playwright-report/`) and the disposable `s2s2s_e2e` DB are not
  committed.

## H. Phase 07 readiness — Facebook Pages

See the **Phase 07 handover** section in `docs/implementation/STATE.md`. Interfaces
are in place: provider registry, credential vault + narrow worker resolver,
capability registry (unknown-by-default), durable operation journal, immutable media
resolution, verified temp-file delivery, signed provider delivery, publication state
machine + receipts + reconciliation, and an existing Facebook adapter. The **Phase 05
Meta permission-verification limitation carries forward**: requested scopes ≠ granted
scopes, and Page discovery alone does not establish publishing authority — Phase 07
must implement granted-permission + Page-level capability evidence against current
official Meta documentation, with no live provider traffic until an approved app and
test Page are configured.
