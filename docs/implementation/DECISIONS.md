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
