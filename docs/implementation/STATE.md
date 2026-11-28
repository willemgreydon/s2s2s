# s2s2s — Implementation State

> Read this + `MASTER-PLAN.md` before making changes. Keep confirmed facts separate from assumptions.

- **Current phase:** 03 — Content Domain Architecture (**done**, verified)
- **Last completed phase:** 03 — Content Domain Architecture
- **Working branch:** `phase-03-content-domain`
- **Date:** 2026-11-28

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

## Phase 04 handover — Reliable Publishing Engine
The content domain now hands the worker a deterministic, approval-bound artifact.
- **How the worker resolves the artifact:** `worker/index.ts::claim()` claims only `scheduled` targets that are fully bound (`revision_id`, `variant_id`, `approval_id`) with a **non-revoked** approval and a connected account; `publisher.ts::executePublication` resolves caption/hashtags from the pinned variant overrides ∥ revision snapshot and assets from `revision_assets` (ordered, digest-verified) — never from live `content`.
- **Stable publication fields:** `(workspace_id, content_id, revision_id, variant_id, approval_id, account_id, scheduled_at, idempotency_key)`; `UNIQUE(workspace_id, idempotency_key)`.
- **Approval validity:** `approval_decisions.revoked_at IS NULL` + `approval_accounts` covering the account; checked at schedule time and again at claim time.
- **Destination identity:** bound to the stable `accounts.id` via composite workspace FK; provider labels are not the binding.
- **Media integrity:** `revision_assets.digest` pinned at revision time; worker blocks on mismatch.
- **States today:** `scheduled → publishing → published | failed | needs_reconcile | needs_reauth`, plus `canceled` and `blocked` (unbound/legacy or approval-revoked). Legacy pending jobs are `blocked`, not runnable.
- **Guarantees already enforced:** deterministic payload, exact approval binding, workspace consistency, fail-closed publishing, no blind replay of ambiguous outcomes.
- **What Phase 04 must add:** durable job claiming with execution leases + heartbeats, stale-lease recovery, attempt/receipt persistence, typed failure classification, retry policy for provably-safe errors only, reconciliation of ambiguous outcomes, a transactional outbox + execution events, worker observability.
- **Execution-schema changes remaining:** lease/heartbeat columns (or a leases table), an attempts/receipts table, a dead-letter path — none blocked by the current content schema.

See `MASTER-PLAN.md` §04 and `PHASE-03-REPORT.md` §I.
