# s2s2s — Technical Decisions

Concise log of significant decisions. For larger ones, add an ADR under `docs/adr/`.

## Phase 01

- **D1 — Publishing kill-switch is a dedicated env var, enforced at the execution boundary.**
  `PUBLISHING_ENABLED` (default off, must equal `"true"`) gates publishing in the worker loop *and* at the top of `executePublication`. Chosen over reusing `AUTO_PUBLISH_IMPORTED` (which only governs import auto-scheduling) so disabling is unambiguous and fail-closed. Defense-in-depth: worker won't claim (no DB side effect); the provider function also refuses.

- **D2 — Env validation stays lazy/startup, not import-time global.**
  `lib/server/env.ts` exposes `loadServerEnv()` (called at worker/migrate/seed startup) + the publishing gate. We did not eagerly validate at module import because tests set `ENCRYPTION_KEY` at runtime and `security.ts` already validates the key lazily at use. Avoids churn of rewiring every `process.env` read.

- **D3 — Plain SQL migrations with a tiny runner; no ORM / migration framework.**
  `scripts/migrate.ts` + `db/migrations/NNNN_*.sql`. Deterministic lexical ordering, per-file transaction, `schema_migrations(version,checksum)`, sha256 integrity check (modified applied migration = hard error), advisory lock for concurrency. Forward-only policy; rollback = new compensating migration. Keeps the scaffold's "no ORM" constraint.

- **D4 — Destructive reset is guarded, not convenient.**
  `db:reset` refuses unless `CONFIRM_DB_RESET` equals the target DB name and the URL/NODE_ENV doesn't look like production. Protects against accidental prod resets (safety constraint #4).

- **D5 — ESLint flat config via `eslint-config-next` directly (no FlatCompat).**
  `eslint-config-next@16` ships flat-config arrays; `FlatCompat` double-wrapped them (circular JSON crash). Spread `core-web-vitals` + `typescript` configs directly. `next lint` is removed in Next 16, so `lint` calls `eslint` directly.

- **D6 — `--env-file-if-exists` in npm scripts.**
  Lets the same scripts load `.env.local` locally and use runner-injected env in CI (Node `--env-file` errors on a missing file).

- **D7 — Single schema source of truth.**
  Removed `db/schema.sql`; `setup-db.ts` is seed-only. Schema lives exclusively in `db/migrations/`.

## Phase 02

- **D8 — Evolve the existing custom session auth; do not adopt an auth framework.**
  Phase 01's opaque-token + server-side `sessions` table is already the recommended shape (revocable, no JWT, nothing sensitive in the client). We added lifecycle (status, rotation, absolute+inactivity lifetimes, revocation) rather than replace it with NextAuth/Lucia — fewer moving parts, no new dependency, and the DB session store was already present.

- **D9 — Sessions: sliding inactivity (7d) capped by an absolute lifetime (30d).**
  `expires_at` is the inactivity deadline, slid forward on activity (throttled to ≤1 write/hour via `last_seen_at`); `absolute_expires_at` is a hard cap set at creation. A session is valid only while both are future, the user is `active`, and it predates no password change — giving disable/password-change/recovery revocation for free.

- **D10 — Centralized typed permission model; one server authorization boundary.**
  `lib/shared/permissions.ts` is the single role→permission source of truth (pure, unit-tested). Every workspace mutation calls `requirePermission(userId, workspaceId, permission)`; middleware is not used as an authorization layer. Only permissions for implemented operations are enforced — no placeholder endpoints. Platform-admin is modeled separately from workspace roles (not implemented).

- **D11 — Workspace isolation enforced at the database, not only in queries.**
  Added composite UNIQUE `(workspace_id, id)` on `content`/`accounts` and composite FKs on `publication_targets`, so the "a publication must not reference another workspace's account/content" invariant holds even if application code regressed. The migration *detects and reports* (RAISE + rollback) legacy cross-workspace rows rather than silently reassigning ownership.

- **D12 — Throttling and audit live in Postgres, not in-memory.**
  `auth_attempts` (account+source scope, finite lock — never permanent, to avoid a DoS lockout) and the widened `events` table share the one infrastructure dependency we already have. Forwarded IP headers are trusted only behind an explicit `TRUST_PROXY_HEADER=true` proxy.

- **D13 — Keep scrypt for passwords in Phase 02; Argon2id deferred.**
  The spec prefers Argon2id but accepts an appropriately configured secure alternative. Node's built-in scrypt (already in `security.ts`, parameterized, constant-time compare) avoids adding a native dependency now. The hash format is self-describing (`scrypt:salt:hash`), so rehash-on-login to Argon2id is a clean future migration. Documented, not hidden.

- **D14 — CSP is enforced with a documented staged `script-src`.**
  Enforced (not report-only) CSP with `frame-ancestors 'none'`, `object-src 'none'`, prod `Strict-Transport-Security`, and no prod `unsafe-eval`. `script-src` still allows `'unsafe-inline'` because the app has no nonce pipeline yet; tightening to per-request nonces via middleware is the named follow-up. We do not claim strict CSP where it is not.

- **D15 — Onboarding/recovery is an admin CLI, not email or self-registration.**
  `scripts/admin.ts` (provision/recover/disable/enable) is the internal-release mechanism; generated credentials are shown once and never persisted or logged. A tokenized invitation/recovery table was deliberately *not* added as unused schema; it is a documented extension point for when a verified email/UI flow exists.

- **D16 — Split `lib/server/auth.ts` into a pure `authz.ts` + a thin request wrapper.**
  The pure layer (sessions, `requirePermission`, membership mutations, origin predicate) imports no `next/headers`, so the adversarial suite exercises the real service + Postgres constraints directly instead of mocking authorization. Routes still import from `@/lib/server/auth` unchanged.

## Phase 03

- **D17 — `content` = stable editorial identity + mutable working draft; each explicit save creates an immutable revision (hybrid model).**
  Rather than splitting into a new identity table, the existing `content` row stays as the durable identity *and* the current working draft (title/caption/hashtags), gaining `current_revision_id`, `campaign_id`, `external_ref`, `archived_at`, `created_by`. Publication-relevant payload is snapshotted into `content_revisions`. Chosen for the least churn to the importer and UI (both keep writing/reading the draft fields) while making every publishable artifact immutable. A revision is created on each explicit save/import — never per keystroke.

- **D18 — Revision/variant immutability enforced by a BEFORE UPDATE trigger, not only in code.**
  `reject_row_update()` raises on any UPDATE of `content_revisions`, `content_variants`, `revision_assets` (INV-03/04). DELETE is intentionally left to FK cascade (workspace/content teardown) and application policy never deletes approved artifacts; ALTER is unaffected so migrations/maintenance still work. Database-level because an application-only guarantee regresses silently.

- **D19 — Concurrency-safe revision numbering via `SELECT … FOR UPDATE` on the parent content row + `UNIQUE(content_id, rev_no)`.**
  `createRevision` locks the content row, reads `MAX(rev_no)+1`, inserts. The unique constraint is the backstop. Verified by a concurrent-creation test (5 parallel creations → gap-free unique numbers). No unprotected read-then-insert.

- **D20 — Approval binds the exact (revision, variant, enumerated account set); authority is the `approval_decision`, never a generic `content.status`.**
  `approval_decisions` + `approval_accounts` record the precise approved artifact and destination scope. A new revision changes `current_revision_id` so a prior approval no longer applies; a newly connected account is not in the enumerated `approval_accounts`. The worker claims on a non-revoked `approval_decision`, not on `content.status` (INV-05).

- **D21 — Single-owner approval is a convenience over the same review/decision primitives, not a second code path.**
  `/api/content/approve` calls `approveCurrentRevision`, which `submitReview` + `recordDecision` for the current revision across the currently connected publishable accounts (an explicit, enumerated scope). The explicit `/api/reviews` + `/api/reviews/decide` endpoints exist for the REVIEWER workflow and share the identical service functions — no blanket auto-approval, no duplicate lifecycle logic.

- **D22 — Channel variants are immutable and auto-created per provider at approval time.**
  A `content_variant` is pinned to a revision; editing one means creating a new variant (optional `predecessor_id` chain), so scheduled publications keep the exact variant they bound (INV-04). Because the current UI has no variant editor, approval auto-creates one default variant per approved provider, derived from the revision — every publication is variant-pinned without UI change. A full variant editor is Phase 11.

- **D23 — Media integrity by digest pinning, not storage introspection.**
  `assets` gains a SHA-256 `content_digest` (the importer already computed it and discarded it) and a `workspace_id`. `revision_assets` captures the ordered asset references *and their digests at revision time*; the worker refuses to publish if an asset's current digest no longer matches the pinned digest (INV-07). Legacy digests are backfilled from the content-addressed filename (`storage/media/<sha256>.<ext>`) where present, else left NULL (unverified) — never fabricated.

- **D24 — Publications bind revision + variant + approval with composite workspace FKs and a runnable-bound CHECK.**
  `publication_targets` gains `revision_id`, `variant_id`, `approval_id` (composite `(workspace_id, …)` FKs) and `CHECK (status <> 'scheduled' OR all three bound)`. The worker resolves its payload from the pinned variant/revision snapshot and pinned assets — never from live `content` (INV-06). This is the deterministic contract Phase 04 consumes.

- **D25 — Legacy publications are classified, never silently re-authorized.**
  `0003` moves existing pending (`scheduled`/`publishing`) targets to an explicit `blocked` state (preserving their history and error context) because they lack revision-bound approval evidence. Published/failed/canceled/needs_* rows are left exactly as-is. Legacy content gets a synthesized revision 1 from its current payload (a real digest, not fabricated) and `current_revision_id`, but **no** approval rows are invented — legacy "approved" content must be re-reviewed before it can publish.

- **D26 — Importer maps a source folder to one stable content identity via `external_ref`; a changed re-import appends a revision.**
  First import creates the content; an unchanged re-import is idempotent (via the `imports` hash); a changed re-import creates a *new immutable revision* of the same content and resets it to `draft` (so approval never carries over). Importer auto-scheduling was removed in Phase 03 — it previously inserted `publication_targets` directly, bypassing approval, which the binding invariant now forbids. `autoPublish` in the manifest is accepted but ignored; governed auto-approval is a later phase.

- **D27 — Transaction boundaries live in the domain service, reused by routes/importer/worker.**
  `lib/server/content.ts` owns every multi-entity operation (revision + asset pinning + draft advance; decision + scope + status; schedule + binding) inside one transaction, and accepts an optional existing `PoolClient` so the importer composes it into its own transaction. No route or worker re-implements lifecycle SQL.

- **D28 — Domain events reuse the existing `events`/`logEvent` table; no event bus yet.**
  `campaign.created`, `content.created`, `content.revision.created`, `content.variant.created`, `review.requested`, `review.approved`, `review.changes_requested`, `review.rejected`, `review.approval_revoked`, `publication.scheduled` are written within the same transaction as the change where it matters. A transactional outbox / async delivery is deferred to Phase 04, consistent with D1's single-infrastructure-dependency stance.
