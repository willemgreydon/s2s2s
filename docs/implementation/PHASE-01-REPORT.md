# Phase 01 — Engineering Baseline — Implementation Report

Date: 2026-11-28 · Branch: `phase-01-foundation`

## A. Executive result
Phase 01 is **complete and verified**. The repository is now reproducible (lockfile + `npm ci`), type-safe, linted, tested, buildable, and has a versioned migration system verified against a real Postgres. The defining safety requirement — **publishing is fail-closed by default** — is implemented at the worker/provider execution boundary and proven by tests and a live worker smoke. No real publishing or OAuth was performed.

## B. Initial repository assessment
A compact (~1,300 LoC), clean, security-conscious Next.js 16 / React 19 / `pg` scaffold existed (dated Nov 26) with routes, worker, importer, publisher, AES-256-GCM token encryption, workspace isolation, origin checks and a capability preflight. Gaps against Phase 01:
1. **Not a git repository**, no lockfile, empty `node_modules`.
2. **No global publishing kill-switch** — `executePublication` called live provider APIs for any `scheduled` target; the only flag (`AUTO_PUBLISH_IMPORTED`) governs import auto-scheduling, not execution. (Highest-severity finding.)
3. No typed env validation layer.
4. Schema was a single `db/schema.sql` applied wholesale — no versioning/integrity/ordering.
5. No ESLint config, no CI, no engineering state docs.
6. Latent flaky test (`pure.test.ts`): ciphertext "tamper" could be a no-op (~1/16 runs).

## C. Engineering changes
**Application / safety**
- `lib/server/env.ts` (new): `publishingEnabled()`, `assertPublishingEnabled()` (fail-closed), `loadServerEnv()` Zod validation (DATABASE_URL, APP_URL, ENCRYPTION_KEY, prod-strict SESSION_COOKIE_SECURE).
- `worker/index.ts`: validates env at startup; skips claiming entirely when publishing disabled (no DB mutation); logs ENABLED/DISABLED.
- `lib/server/publisher.ts`: `assertPublishingEnabled()` at the top of `executePublication` (before any DB read / decrypt / fetch).

**Database**
- `scripts/migrate.ts` (new): forward-only runner — lexical order, per-file transaction, `schema_migrations(version,checksum)`, sha256 integrity check, advisory lock; `--reset` guarded by `CONFIRM_DB_RESET` + prod refusal.
- `db/migrations/0001_init.sql` (new): baseline schema. `db/schema.sql` removed.
- `scripts/setup-db.ts`: now seed-only + `loadServerEnv()`.
- Scripts: `db:migrate`, `db:setup` (migrate+seed), `db:reset`.

**Security / config**
- `.env.example`: documented `PUBLISHING_ENABLED` kill-switch (default false).
- Scripts use `--env-file-if-exists` (CI-safe).

**Quality / CI**
- ESLint flat config (`eslint.config.mjs`) via `eslint-config-next` directly; `lint` script.
- `.github/workflows/ci.yml`: least-privilege; Postgres service; `npm ci` → typecheck → lint → test → migrate (×2, idempotency) → build → `npm audit`. `PUBLISHING_ENABLED=false`.
- `tests/publishing.test.ts` (new): proves fail-closed behavior incl. the execution boundary.
- `tests/pure.test.ts`: fixed flaky tamper assertion (deterministic nibble flip).

**Docs**
- `docs/implementation/{MASTER-PLAN,STATE,DECISIONS,PHASE-01-REPORT}.md`; `CLAUDE.md` updated to point future agents at STATE + MASTER-PLAN.

## C. Files created / modified
- New: `lib/server/env.ts`, `scripts/migrate.ts`, `db/migrations/0001_init.sql`, `eslint.config.mjs`, `.github/workflows/ci.yml`, `tests/publishing.test.ts`, `package-lock.json`, `docs/implementation/*`.
- Modified: `package.json`, `worker/index.ts`, `lib/server/publisher.ts`, `scripts/setup-db.ts`, `.env.example`, `components/Dashboard.tsx`, `tests/pure.test.ts`.
- Removed: `db/schema.sql`.

## D. Verification matrix
| Command | Status | Result |
|---------|--------|--------|
| `npm ci` / `npm install` | ran | pass — 365 pkgs, lockfile written, 0 vulnerabilities |
| `npm run typecheck` | ran | pass |
| `npm run lint` | ran | pass — 0 errors, 9 pre-existing warnings |
| `npm test` (×3) | ran | pass — 11 tests, stable |
| `npm run build` | ran | pass — all routes compiled |
| `npm run db:migrate` (+ re-run) | ran (temp Postgres 17) | pass — applied `0001_init`; re-run no-op |
| `npm run db:setup` (+ re-run) | ran | pass — owner + 3 workspaces; idempotent |
| `npm run db:reset` (no confirm) | ran | pass — refused as designed |
| worker startup (publishing unset) | ran | pass — "Publishing DISABLED (fail-closed)" |
| app route smoke (prod server) | ran | pass — `/`307, `/login`200, `/api/health` ok+db connected, `/api/state` 401, `POST /api/publications` 403 |
| log secret scan | ran | pass — none found |

## E. Remaining risks (ordered)
1. **No Docker in the build environment.** Verification used a throwaway local Postgres cluster. The documented dev path (`docker-compose.yml`) and CI Postgres service are configured but were not run via Docker here. CI will exercise the Docker/service path on first push. — low.
2. **Pre-existing lint warnings** (unused imports; `window.location.href` navigation). Non-blocking; deferred to Phase 11. — low.
3. **Auth hardening not started** (throttling, security headers, CSRF token, recovery) — explicitly Phase 02 scope. — expected.

## F. Phase 02 readiness
Ready. The baseline (deterministic install, migrations, env validation, fail-closed publishing, CI) is in place with no foundational rework pending. Phase 02 (Identity & Workspace Isolation) can start against `db/migrations/` conventions and the env layer. No external blockers.

> Not done / out of scope by design: real publishing, live OAuth, production deployment, UI redesign, brand changes.
