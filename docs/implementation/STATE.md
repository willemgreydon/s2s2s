# s2s2s — Implementation State

> Read this + `MASTER-PLAN.md` before making changes. Keep confirmed facts separate from assumptions.

- **Current phase:** 06 — Media Infrastructure (**engineering-complete** 2026-11-28; environmental release gates carried forward) + **M06.05.2.3 deployment complete** (security-m06.05.2.1 merged via PR #5; production promoted 2026-12-06)
- **Last completed phase:** 06 — Media Infrastructure (security closure M06.05.2.3)
- **Working branch:** `main` (all security branches merged); **main** = `b510f6e` (PR #5 merged 2026-12-06T17:09Z)
- **Date:** 2026-12-06
- **Production:** LIVE — `dpl_FtZDPoPUPL4LtbSeHtpuQvRwZfHK`, SHA `b510f6e` (PR #5 merged; Vercel promote from staged `dpl_6CxxEnRtB7Dsu1EBQm68ekxHYYXy`), at `s2s2s.mitterbergerlab.at`. RC `38a6631` verified unchanged at PR #5 head before merge.
- **Rollback:** `dpl_3tJrpv8ywJhTrV7YxZuDYQesArsy` (`03799f6f`) — `vercel promote dpl_3tJrpv8ywJhTrV7YxZuDYQesArsy --scope willemgreydons-projects`
- **Next task:** **Phase 07 — Facebook Pages Production Integration**. Owner gates before first live provider connection documented in `PROVIDER-ACTIVATION-RUNBOOKS.md`. Gate A (public launch) BLOCKED. Gate B (live provider credential storage) BLOCKED. Gate C (automated live publishing) BLOCKED. Gate D = non-blocking improvements.
- **Parallel UI track:** branch `experience-upgrade` MERGED into `main` via PR #3 (2026-12-06T13:46:08Z).
- **Security track:** `security-m06.05.1` MERGED via PR #4 (2026-12-06T15:33:03Z); `security-m06.05.2.1` MERGED via PR #5 (2026-12-06T17:09Z). M06.05.2.3 deployment verified: health OK, auth boundaries enforced, canonical aliases confirmed.

## Phase 06 progress (Media Infrastructure)
Disposable Postgres for all DB verification: cluster on **:55406** (NOT the stale `.env.local` :55432), DBs `s2s2s_fresh` (0001–0006) and `s2s2s_upg` (0005-DB + 0006). Docker daemon still down → S3 real-endpoint verification remains an explicit release gate (env-gated suite retained). ffmpeg/ffprobe/sharp all present and exercised with real transforms.

**Landed + verified (fake/real-local):**
- Migration `0006` + storage abstraction (local + S3 adapter) + byte-driven inspection + canonical verified ingestion (prior 5 commits).
- **Task I/K — image renditions** (`lib/server/media/renditions.ts`): canonical spec → `spec_digest` identity, idempotent per `(workspace, source, spec_digest)`; real sharp auto-orient + bounded resize + webp + EXIF strip; output flows through the same verified ingestion (re-hash/inspect/content-address/dedup); source integrity verified before processing. 6 unit + 5 integration tests.
- **Task J — video renditions** (`lib/server/media/video.ts` + renditions): hardened ffmpeg (explicit arg arrays, `-nostdin`, `-protocol_whitelist file`, timeouts; source streamed to a temp file from a verified object, cleaned up). `poster` (frame → image pipeline) + `mp4_720` (bounded H.264/AAC, duration-capped). Fixed `inspectVideoFile` mime (ffprobe shared demuxer name → keyed on `major_brand`). 4 integration tests.

**Gate status this stage:** `npm run typecheck` 0 errors; `npm run lint` 0 errors / 7 pre-existing warnings (0 introduced); `npm test` 60 unit (59 pass, 1 env-gated S3 skip); `npm run test:integration` **96 pass / 0 fail / 0 skip** on `s2s2s_fresh` (run with `DATABASE_URL=postgresql://postgres@localhost:55406/s2s2s_fresh` + `ENCRYPTION_KEY` from `.env.local`); `npm run build` PASS (27 routes incl. `/api/media`, `/api/media/[id]`, `/api/public/media/[id]`).

**Stage B landed + verified (canonical pipeline is now authoritative):**
- **Task Q — importer** (`lib/server/importer.ts`): rewired onto canonical ingestion; each file is inspected/bounded/hashed/committed to the immutable object store and the asset references `object_id` (storage_path = non-fs `object://` sentinel). No competing on-disk copy; changed bytes → new object → new revision → no inherited approval.
- **Task O — publisher** (`lib/server/publisher.ts`): resolves the exact approved bytes `revision_assets → assets.object_id → media_objects → storage`, verifies them, and **materializes once into a controlled temp file** the adapter dispatches (no check-then-reopen TOCTOU, `lib/server/media/access.ts`). Missing/tombstoned/digest-mismatched canonical object **BLOCKS** (ASSET_INTEGRITY_FAILED) — **never** falls back to `storage_path`. Legacy (`object_id` NULL) keeps the equivalent read-once+digest-assert path. FB adapter dispatches the materialized bytes; IG adapter uses Task N delivery (no raw public URL).
- **Task N — provider delivery** (`lib/server/media/delivery.ts` + `app/api/public/media/[id]`): scoped, bounded, revocable grant bound to object + currently-executing publication + account; signed URL is a derived bearer capability (never stored/logged); route re-hashes before serving.
- **Task M — private delivery** (`app/api/media/[id]`): authenticated workspace member + `content.read`; committed objects by derived key only (no quarantine/fs path); rendition bound to its source; video range requests.
- **Task L — durable worker** (`lib/server/media/jobs.ts` + `worker/index.ts`): atomic claim, fenced heartbeat/complete, stale-lease recovery, bounded retry, single-flight via the idempotent rendition identity; runs regardless of the publishing kill-switch; never calls a provider. ffmpeg/ffprobe get a minimal env (no secrets/keys).
- **Task R — conservative GC** (`lib/server/media/gc.ts`): reference-safe two-stage (tombstone → sweep) with 24h grace; OFF unless `MEDIA_GC_ENABLED=true`. **Task S — media listing API** (`app/api/media`). **Task W** — lifecycle events emitted (media.object.committed / rendition.created / job.completed/failed / object.collected).
- **Mandatory e2e regression** (`tests/media-e2e.integration.ts`, 4 cases): import A → object+revision → approve → schedule → replace with B → re-import → new object/revision; original approval does not cover B; the scheduled publication still dispatches **exactly bytes A**; corruption + tombstone of the canonical object block with **zero provider calls**; cross-workspace object reference rejected by the composite FK.

**Stage D/E landed + verified (closure, 2026-11-28):**
- **Task P — legacy remediation** (`lib/server/media/remediate.ts` + `scripts/remediate-media.ts`, `npm run remediate-media`): inspect/dry-run/commit; binds a canonical object to a legacy asset ONLY when current bytes provably match the historical digest; preserves+blocks uncertain (missing/mismatched digest, unsafe path, missing bytes, unsupported); never mutates revision bindings, deletes legacy files, or fabricates approvals. 8 integration tests.
- **Task S/T — media experience**: `POST /api/media` (verified upload), `POST /api/media/[id]` (rendition request), enriched `GET /api/media` (excludes derived result objects; honest job status). Dashboard **Library** view: upload → verified listing → authorized img/video preview → rendition request → real processing stage (no fake %) → completed preview; workspace-isolated; accessible (`role=status`/`role=alert`, keyboard controls).
- **Task U — browser verification**: Playwright chromium smoke (`tests/e2e/`, `npm run test:e2e`) against an isolated app + media worker + disposable `s2s2s_e2e`. 2 specs pass (channels, media). Fixed a real defect found in-browser: rendition result objects leaked into the primary listing (obs 208).
- **Task Y — bounded perf** (`scripts/perf-media.ts`, `npm run perf-media`): local numbers recorded in `PHASE-06-REPORT.md` §E (NOT SLAs).
- **Task Z — deploy config**: `.env.example` media surface; `MEDIA-INFRASTRUCTURE.md` + `MEDIA-OPERATIONS.md`; native dep (ffmpeg/ffprobe/sharp) + private-bucket requirements documented; prod local-storage fallback refused.
- **§4 security re-verified in integrated code**: legacy fallback fail-closed; `content.read` is the canonical media permission (no `media.read` in Phase-02 matrix) + negative regression (`media-authz.integration.ts`, 3 tests); provider-grant issue≠redeem distinction; reference-safe GC OFF by default.
- **Gates (full regression)**: typecheck 0; lint 0 errors/6 warnings; unit 60 (59 pass, 1 env-gated S3 skip); integration **107 pass / 0 fail / 0 skip**; build PASS (29 routes); e2e 2 specs pass; migration idempotent; worker boots fail-closed.

**Environmental release gate (unchanged):** real S3-compatible endpoint remains **UNVERIFIED** (Docker down, MinIO absent, :9000/:9001 closed — not re-checked this cycle per directive); env-gated `storage-s3.test.ts` + production gate retained; no fake substitution. See `PHASE-06-REPORT.md` §F.

## Phase 07 handover — Facebook Pages Production Integration
The media + authorization + execution scaffolding Phase 07 needs is in place. Actual interfaces:
- **Facebook authorization strategy / provider registry:** `lib/shared/providers.ts` (`PROVIDERS`, secret-free) + `lib/server/registry.ts`. Facebook strategy modeled; OAuth flow in `lib/server/oauth.ts` (transactions single-use, bound to user+session+provider+client-config).
- **Credential vault + worker resolution:** `lib/server/vault.ts` (AES-256-GCM, AAD-bound, key-versioned/rotatable). The ONLY token access point at dispatch is the narrow resolver `openAccountToken`/`lib/server/credentials.ts` — never read `accounts.encrypted_token` directly.
- **Capability registry:** `provider_capabilities`, unknown-by-default; `capabilityGate`/`requiredCapability` already block an operation without verified support. Phase 07 must populate granted-permission + Page-level publishing capability evidence.
- **Durable operation journal:** `provider_operations` (resumable by `op_key`, Phase-04 fencing, explicit ambiguity) — wire FB container/post operations onto it for resumable, non-duplicating uploads.
- **Immutable media resolution + verified delivery:** `publisher.ts verifyAndMaterialize` (exact approved bytes → controlled temp file, no TOCTOU) and `lib/server/media/delivery.ts` + `/api/public/media/[id]` (scoped signed provider-fetch). The existing `facebookAdapter` dispatches materialized bytes to `/photos` or `/feed`.
- **Publication state + receipts + reconciliation:** `publication_targets` state machine, `publication_attempts`, append-only `publication_receipts`, `recoverStaleLeases`, `attemptReconcile` (capability `supportsReconcile`, currently false for all real adapters — unknown never defaulted to supported).
- **Carry-forward limitation (Phase 05):** requested scopes ≠ granted scopes; Page discovery ≠ publishing authority. Phase 07 must verify granted permissions and Page-level capability against current official Meta docs. **Prerequisites for authorized FB testing:** an approved Meta developer app, a test Page + eligible professional account, and `PUBLISHING_ENABLED=true` only after those are confirmed. No live provider traffic occurred in Phase 06.
See `PHASE-06-REPORT.md` and `MASTER-PLAN.md` §07.

## Verified capabilities — Phase 05 (ran and observed this phase)
- `npm run typecheck` — passes (0 errors).
- `npm run lint` — passes (0 errors; **7** pre-existing warnings; 0 introduced).
- `npm test` — **31** unit tests pass (20 prior + 7 credential-vault + 4 registry/PKCE).
- `npm run test:integration` — **59** pass against real Postgres (43 prior, unchanged + **16 new**): OAuth transaction single-use/replay/expiry/wrong-user/session/provider, concurrent-callback single-winner, discovery→explicit-selection, capability unknown-by-default, account-substitution rejection, vault-sealed resolver, grant-credential refresh (AAD consistency), refresh rotate/unsupported/LOCKED/STALE/ambiguous/invalid-grant, operation-journal durable-intent/resume/stale-fence/ambiguity, and an end-to-end interrupted multi-stage upload that reuses its container and publishes once.
- `npm run build` — passes; new routes `/api/channels`, `/api/channels/connect`, `/api/channels/discovered`.
- `npm run db:migrate` — applies `0001`–`0005`; idempotent re-run no-op. **Phase 04 → 05 upgrade:** legacy account preserved; external identity trigger blocks id change; `accounts.status` CHECK added; no credentials fabricated/migrated in SQL.
- `npm run rotate-keys` — dry-run + execute k1→k2: 7 credentials + 5 account tokens rotated, **0 undecryptable**.
- **Zero real provider traffic** (deterministic fakes via DI); publishing kill-switch intact.

## Provider authorization (implemented, Phase 05)
- **Registry:** `lib/shared/providers.ts` (`PROVIDERS`) — secret-free strategy/PKCE/refresh/scope/impl-state; server config in `lib/server/registry.ts`. Future providers represented honestly (NOT_IMPLEMENTED / MANUAL_HANDOFF / ACCESS_REVIEW_REQUIRED); no fake connected accounts.
- **OAuth transactions:** `provider_authorization_transactions` — durable, single-use, bound to user+session+provider+client-config; state as digest; PKCE verifier sealed (`lib/server/oauth.ts`). PKCE S256 implemented + tested, sent only where documented (none of the three initial providers). Mix-up defense = provider binding + registry endpoints + exact redirect from `APP_URL`.
- **Credential vault:** `lib/server/vault.ts` — AES-256-GCM, envelope `v2:kid:iv:tag:ct`, AAD bound to `{workspace,provider,category,credentialId,grant,account}`; legacy v1 readable (flagged). Key versioning (`ENCRYPTION_KEY_ID` + `ENCRYPTION_KEYS_PREVIOUS`); guarded, verified, CAS-fenced rotation (`scripts/rotate-keys.ts`). See `docs/engineering/CREDENTIAL-VAULT.md`.
- **Grants/accounts:** `provider_grants` (authorizing user) + sealed user token in `provider_credentials`; account access tokens stay in `accounts.encrypted_token` (worker-canonical, now v2). Explicit selection via `provider_discovered_accounts`; **stable external identity enforced by a DB trigger**; reconnect substitution rejected.
- **Refresh engine:** provider-aware; refresh lease + `cred_version` CAS (LOCKED/STALE); ambiguous/invalid-grant → `needs_reauth` (`lib/server/credentials.ts`).
- **Capabilities:** `provider_capabilities`, unknown-by-default; worker refuses an operation without verified support (accounts with evidence); legacy accounts keep Phase-04 behavior (documented boundary).
- **Connection lifecycle:** derived in `/api/channels` + UI from status + capability evidence; `accounts.status` is the single worker gate.
- **Operation journal:** `provider_operations` — durable intent, resume by `op_key`, Phase-04-lease fencing, explicit ambiguity (see `PUBLISHING-ENGINE.md`).
- **Worker integration:** narrow credential resolver opens the pinned account token via the vault at the dispatch boundary + capability gate; Phase-04 fence/kill-switch preserved.
- **Docs:** `docs/engineering/PROVIDER-AUTHORIZATION.md`, `CREDENTIAL-VAULT.md`, `docs/integrations/PROVIDER-SETUP.md`, `PHASE-05-REPORT.md`.

## Verified capabilities — Phase 04 (ran and observed this phase)
- `npm run typecheck` — passes (0 errors).
- `npm run lint` — passes (0 errors; **7** pre-existing warnings; 0 introduced).
- `npm test` — **20** unit tests pass (17 prior + 3 new pure execution-policy tests).
- `npm run test:integration` — **43** pass against real Postgres (28 prior + **14 new failure-injection cases** + 1 cancel-service test); re-run 3× with no flakes. Groups: concurrent claims, lease fencing, crash-before-dispatch, crash-after-dispatch, lost-response→reconcile, receipt-recovery, safe-retry+exhaustion, ambiguous-timeout, cancellation, approval-revocation, asset-integrity (incl. NULL-digest regression), independent destinations, outbox atomicity, kill-switch.
- `npm run build` — passes; new route `/api/publications/cancel`.
- `npm run db:migrate` — applies `0001`–`0004`; idempotent re-run no-op; checksum integrity enforced. **Phase 03 → 04 upgrade:** `published` history (and `remote_id`) untouched; a legacy in-flight `publishing` row → `needs_reconcile`; **no attempts/receipts fabricated**.
- Worker boots **"Publishing DISABLED (fail-closed)"** with `PUBLISHING_ENABLED` unset; **zero real provider traffic** (tests use a deterministic fake adapter via DI).

All DB/runtime checks ran against a throwaway local Postgres 17 cluster (no Docker). See `PHASE-04-REPORT.md` and `docs/engineering/PUBLISHING-ENGINE.md`.

## Publishing engine (implemented, Phase 04)
- **Durable execution:** `publication_targets` carries the queue + current state + the lease (owner, minted `lease_token` for fencing, `lease_expires_at`, `heartbeat_at`, `attempt_count`, `next_attempt_at`, `failure_code`, `stage`, `cancel_requested_at`). `publication_attempts` = immutable per-effort history; `publication_receipts` = append-only confirmed evidence (one per target); `outbox_events` = transactional event stream.
- **Claim + fencing:** `claimDue` = `SELECT … FOR UPDATE SKIP LOCKED` + minted lease token (at-most-one claim); every authoritative write is fenced on `(lease_owner, lease_token, status='publishing')`.
- **Recovery:** `recoverStaleLeases` reclaims expired-lease rows by evidence (receipt→published; post-dispatch→needs_reconcile; pre-dispatch→retry_wait).
- **Safety:** typed `(code, certainty)` failure taxonomy (`lib/shared/execution.ts`); only proven `not_executed` retries (bounded backoff, persistent `next_attempt_at`, `MAX_ATTEMPTS=5`); `executed`/`unknown` → `needs_reconcile`, never blind-replayed. Reconciliation via adapter `inspect` (capability `supportsReconcile`, unknown-by-default). **NULL/invalid/mismatched asset digests now block execution** (byte-level re-hash — closes the Phase 03 fail-open).
- **Fail-closed enforced twice:** engine `deps.enabled` flag + real adapters call `assertPublishingEnabled()` at the network boundary.
- **Operator surface:** `cancelPublication` + `/api/publications/cancel` (`publications.cancel` + CSRF); `/api/state` exposes per-publication status/attempt_count/failure_code/next_attempt_at/receipt.

## Verified capabilities — Phase 03 (ran and observed this phase)
- `npm run typecheck` — passes.
- `npm run lint` — passes (0 errors; 7 pre-existing non-blocking warnings; none introduced this phase).
- `npm test` — **17** unit tests pass (unchanged from Phase 02).
- `npm run test:integration` — **28** pass against a real disposable Postgres: 13 Phase-02 isolation/authz tests (one adjusted to a non-runnable status so the new runnable-binding CHECK doesn't preempt its composite-FK assertion) + **15 new content-domain tests** (revision creation/history/concurrency/immutability/cross-workspace; variant immutability; exact approval binding + non-inheritance; revocation blocking; unapproved-can't-schedule; pinned-payload-unchanged-after-edit; digest pinning + foreign-asset rejection; importer idempotency + change→new-revision + no approval inheritance; approval-reset-on-edit).
- `npm run build` — production build passes; **20 routes** compile (new: `/api/campaigns`, `/api/content/revisions`, `/api/content/variants`, `/api/reviews`, `/api/reviews/decide`).
- `npm run db:migrate` — applies `0001`+`0002`+`0003`; idempotent re-run is a no-op; checksum integrity enforced.
  - Fresh DB: all three apply cleanly.
  - **Existing Phase-02 DB:** `0003` applied over legacy data — revision 1 synthesized per content row from its current payload; `current_revision_id` set; `assets.content_digest` backfilled from content-addressed filenames (NULL where unverifiable); pending publications moved to `blocked`; `published`/`failed`/etc. untouched; **no approvals or authorship fabricated**.
- Worker boots **"Publishing DISABLED (fail-closed)"** with `PUBLISHING_ENABLED` unset; `claim()` keys on a non-revoked approval; kill-switch intact.

All DB/runtime checks ran against a throwaway local Postgres 16 cluster (no Docker required). See `PHASE-03-REPORT.md` for the full matrix and `docs/engineering/CONTENT-DOMAIN.md` for the architecture.

## Content domain (implemented, Phase 03)
- **Identity vs. version:** `content` = stable identity + mutable working draft (`current_revision_id`, `campaign_id`, `external_ref`, `archived_at`). Publication-relevant payload lives in immutable `content_revisions` (append-only trigger, `UNIQUE(content_id, rev_no)`, concurrency-safe numbering via `FOR UPDATE`).
- **Variants:** immutable `content_variants` pinned to a revision; editing creates a new variant.
- **Media:** `assets` gains SHA-256 `content_digest` + `workspace_id`; `revision_assets` pins ordered references with digests; the worker refuses to publish on a digest mismatch (INV-07).
- **Governance:** `review_requests` + append-only `approval_decisions` + `approval_accounts` bind an approval to an exact revision/variant and an **enumerated** account set. Single-owner approval (`/api/content/approve`) and the explicit REVIEWER flow (`/api/reviews`, `/api/reviews/decide`) share the same service primitives.
- **Publication binding:** `publication_targets` binds `(revision, variant, approval, account)` with composite FKs + a runnable-bound CHECK; the worker resolves payload from the pin, never live content (INV-06).
- **Campaigns:** `campaigns` grouping, workspace-consistent; independent lifecycle.
- **Importer:** rewired onto the domain (external-ref identity, change→new revision, digests stored, auto-scheduling removed).
- **Domain service:** `lib/server/content.ts` owns all multi-entity transactions.

## Security architecture (implemented)
- **Identity:** opaque user id; `users.status` (active/disabled); `password_changed_at`. scrypt password hashing (Node built-in; Argon2id deferred — see DECISIONS D13). Generic auth failures; bounded input length.
- **Sessions:** opaque 32-byte tokens, sha256 at rest, never in URLs/logs. Sliding inactivity (7d) + absolute cap (30d). Rotation on login (fixation defense). Immediate logout revocation; full revocation on disable / password change / recovery. HttpOnly, Secure (prod), SameSite=Lax, host-only, explicit path.
- **Authorization:** 6 workspace roles (OWNER/ADMIN/EDITOR/REVIEWER/PUBLISHER/VIEWER) → typed permissions in `lib/shared/permissions.ts`; single server boundary `requirePermission(userId, workspaceId, permission)` on every workspace mutation. Platform-admin is modeled separately (not a workspace role) — deliberately not implemented.
- **Workspace isolation:** app-level workspace-scoped queries (Phase 01) + **DB-level composite FKs** — `publication_targets(workspace_id, content_id)` and `(workspace_id, account_id)` reference composite-unique keys on `content`/`accounts`, so a publication can never bind another workspace's content or account even with guessed ids.
- **Throttling:** DB-backed, account- + source-aware, 5 attempts / 15 min → 15-min finite lock (no permanent lockout); `x-forwarded-for` trusted only when `TRUST_PROXY_HEADER=true`.
- **CSRF / request integrity:** enforced same-origin check on every state-changing route (missing Origin rejected); SameSite=Lax cookie; no state-changing GET. OAuth callback left as a legitimate GET redirect.
- **Security headers:** enforced CSP (frame-ancestors 'none', object-src 'none', no prod `unsafe-eval`), HSTS in prod, nosniff, Referrer-Policy, Permissions-Policy, X-Frame-Options.
- **Audit:** `events` widened (nullable workspace, `actor_id`, `correlation_id`, `outcome`); `audit()` writer; auth.succeeded/failed/throttled, session.revoked, membership.added/removed, role.changed captured. No secrets stored.

## Safety invariants (still enforced)
- Publishing **fail-closed** (`PUBLISHING_ENABLED=true` required) — unchanged, still proven by `tests/publishing.test.ts`.
- Encryption key validated as 64-hex before use.

## Remaining risks / outstanding
- **MFA not implemented** — documented release blocker before internet-facing production (extension points noted in `docs/security/SECURITY.md`). Does not gate the private phase.
- CSP `script-src` uses `'unsafe-inline'` (no nonce yet) — a documented staged rollout; nonce-based tightening via middleware is the follow-up. **Enforced, not report-only.**
- Onboarding/recovery is an admin CLI (no email infra); tokenized invitation/recovery table is a documented future extension.
- `import` route is workspace-agnostic (scans inbox folders on disk) — authenticated but not permission-scoped; acceptable pre-provider phase, revisit in Phase 06/10.
- Remote GitHub Actions run and Docker Compose remain unverified in this environment (no Docker); integration tests are wired into CI after migration.
- Pre-existing lint warnings (unused imports, `window.location.href` nav) remain; cosmetic, deferred.

## External dependencies / environment
- Provider credentials intentionally empty; no live OAuth performed.
- Docker not available in build env; disposable local Postgres used for all DB verification.

## Phase 06 handover — Media Infrastructure
Phase 05 gives media work the durable + authorization scaffolding it needs.
- **Operation journal ready for media:** `provider_operations` persists upload-session / container / asset ids keyed by a worker-independent `op_key`; media preparation and upload become resumable operations with explicit ambiguity (no duplicate uploads across attempts). Wire real adapters onto it in Phases 07–09.
- **Media capability evidence:** `provider_capabilities` already models `media_upload`, `single_image`, `multi_image`, `carousel`, `video`, `short_video`, `stories`, `remote_process` per account (unknown-by-default). Phase 06 should populate/verify these as media support lands.
- **Provider-accessible delivery:** Instagram requires a public HTTPS image URL (`PUBLIC_MEDIA_BASE_URL` + signed `/api/public/assets/[id]`). Phase 06 replaces local-disk delivery with S3-compatible storage + signed URLs reachable by providers; the digest-pinned asset integrity (Phase 03) and byte-level re-hash preflight (Phase 04) must be preserved.
- **Credential boundary:** the narrow worker credential resolver (`lib/server/credentials.ts`) is the only token access point; media upload calls must obtain tokens through it, not by reading `accounts.encrypted_token` directly.
- **Security boundaries:** signed-URL generation stays server-only; no credential ever reaches a media URL or transform log. Legacy assets with NULL/unverifiable digests remain blocked from new publication until remediated.
- **No authorization deficiency blocks FB/IG/LinkedIn publishing.** Remaining provider gaps (per-provider `inspect`/reconcile, resumable uploads wired into adapters) are Phase 07–09. Do not implement production object storage prematurely.

See `PHASE-05-REPORT.md` §K and `MASTER-PLAN.md` §06.

## Phase 05 handover (delivered) — Provider Authorization
The execution engine defined the exact provider surfaces Phase 05 satisfied.
- **Provider execution contract:** `ProviderAdapter` in `lib/server/publisher.ts` — `execute(ctx)`, optional `inspect(ctx)`, `supportsReconcile` (currently `false` for all real providers; **unknown is never defaulted to supported**). Real adapters (`REAL_ADAPTERS`) assert `assertPublishingEnabled()` before any network I/O.
- **Credential access boundary:** the engine decrypts `accounts.encrypted_token` (via `lib/server/security.decrypt`) only in-process, only at the dispatch boundary, and passes the plaintext token to the adapter in `ctx.token` — never persisted, logged, or placed in attempts/receipts/outbox. Phase 05 must keep this the single decryption point.
- **Destination identity:** bound to the stable `accounts.id` (composite workspace FK); `provider_account_id` is the provider-side handle. Account `status` gates claiming (`connected`) and recovery flags `needs_reauth`.
- **Authorization-failure path:** `AUTHORIZATION_REQUIRED` → target `needs_reauth` + `accounts.status='needs_reauth'`; scheduled targets become claimable again once reconnected with a valid, unexpired token. Token expiry is checked at preflight.
- **Capability registry input:** Phase 05's per-provider capability matrix should populate `supportsReconcile` (and future `inspect`) so the reconciliation engine can automatically resolve ambiguous real-provider outcomes (today: operator-driven).
- **What Phase 05 owns:** RFC-9700 OAuth flows, encrypted credential store with key versioning + rotation, revocation/deauth callbacks, scope verification at connect and before scheduling, connection health.
- **No execution-architecture deficiency blocks real provider integration.** The remaining provider gaps — per-provider `inspect`/reconcile and resumable multi-stage uploads (IG container reuse across attempts) — are Phase 07–09.

See `MASTER-PLAN.md` §04/§05, `PHASE-04-REPORT.md`, and `docs/engineering/PUBLISHING-ENGINE.md`.
