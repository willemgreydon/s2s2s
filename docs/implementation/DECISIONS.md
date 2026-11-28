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
