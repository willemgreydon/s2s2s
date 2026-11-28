# s2s2s — Implementation State

> Read this + `MASTER-PLAN.md` before making changes. Keep confirmed facts separate from assumptions.

- **Current phase:** 04 — Reliable Publishing Engine (**done**, verified)
- **Last completed phase:** 04 — Reliable Publishing Engine
- **Working branch:** `phase-04-publishing-engine`
- **Date:** 2026-11-28
- **Next task:** Phase 05 — Provider Authorization (see handover at the bottom)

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

## Phase 05 handover — Provider Authorization
The execution engine now defines the exact provider surfaces Phase 05 must satisfy.
- **Provider execution contract:** `ProviderAdapter` in `lib/server/publisher.ts` — `execute(ctx)`, optional `inspect(ctx)`, `supportsReconcile` (currently `false` for all real providers; **unknown is never defaulted to supported**). Real adapters (`REAL_ADAPTERS`) assert `assertPublishingEnabled()` before any network I/O.
- **Credential access boundary:** the engine decrypts `accounts.encrypted_token` (via `lib/server/security.decrypt`) only in-process, only at the dispatch boundary, and passes the plaintext token to the adapter in `ctx.token` — never persisted, logged, or placed in attempts/receipts/outbox. Phase 05 must keep this the single decryption point.
- **Destination identity:** bound to the stable `accounts.id` (composite workspace FK); `provider_account_id` is the provider-side handle. Account `status` gates claiming (`connected`) and recovery flags `needs_reauth`.
- **Authorization-failure path:** `AUTHORIZATION_REQUIRED` → target `needs_reauth` + `accounts.status='needs_reauth'`; scheduled targets become claimable again once reconnected with a valid, unexpired token. Token expiry is checked at preflight.
- **Capability registry input:** Phase 05's per-provider capability matrix should populate `supportsReconcile` (and future `inspect`) so the reconciliation engine can automatically resolve ambiguous real-provider outcomes (today: operator-driven).
- **What Phase 05 owns:** RFC-9700 OAuth flows, encrypted credential store with key versioning + rotation, revocation/deauth callbacks, scope verification at connect and before scheduling, connection health.
- **No execution-architecture deficiency blocks real provider integration.** The remaining provider gaps — per-provider `inspect`/reconcile and resumable multi-stage uploads (IG container reuse across attempts) — are Phase 07–09.

See `MASTER-PLAN.md` §04/§05, `PHASE-04-REPORT.md`, and `docs/engineering/PUBLISHING-ENGINE.md`.
