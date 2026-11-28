# s2s2s — Implementation State

> Read this + `MASTER-PLAN.md` before making changes. Keep confirmed facts separate from assumptions.

- **Current phase:** 02 — Identity & Workspace Isolation (not started)
- **Last completed phase:** 01 — Engineering Baseline (verified)
- **Working branch:** `phase-01-foundation`
- **Date:** 2026-11-28

## Verified capabilities (ran and observed this phase)
- `npm ci` deterministic install; lockfile committed. Node `>=22.18.0` (built on v24.16.0).
- `npm run typecheck` — passes.
- `npm run lint` — passes (0 errors; 9 pre-existing non-blocking warnings).
- `npm test` — 11 tests pass (incl. fail-closed publishing proofs).
- `npm run build` — production build passes; all routes compile.
- `npm run db:migrate` — applies `0001_init`; idempotent re-run is a no-op; checksum integrity enforced.
- `npm run db:setup` — migrate + seed; seed idempotent (owner + 3 workspaces: mitterbergerlab, sixfoldos, thinkingos).
- `npm run db:reset` — refuses without `CONFIRM_DB_RESET=<dbname>` and refuses prod-looking URLs.
- Worker boots and logs **"Publishing DISABLED (fail-closed)"** with `PUBLISHING_ENABLED` unset; claims nothing.
- App runtime smoke (prod server, real Postgres): `/`→307, `/login`→200, `/api/health`→`{status:ok,database:connected}`, `/api/state`→401, `POST /api/publications`→403. No secrets in logs.

All DB/runtime checks were run against a throwaway local Postgres 17 cluster (no Docker required for verification; `docker-compose.yml` remains the documented dev path).

## Safety invariants (enforced)
- Publishing is **fail-closed**: real provider side effects require `PUBLISHING_ENABLED=true`. Gated at (1) the worker loop (no claim when disabled → no DB mutation) and (2) `executePublication` top (`assertPublishingEnabled()` before any DB read / token decrypt / fetch). Proven by `tests/publishing.test.ts`.
- `AUTO_PUBLISH_IMPORTED` only governs auto-scheduling of imports; it is **not** the execution gate.
- Encryption key validated as 64-hex before any encrypt/decrypt (`lib/server/security.ts`).

## Outstanding defects / risks
- Pre-existing lint warnings (unused imports in components; `window.location.href` nav pattern in `Dashboard.tsx`/`LoginForm.tsx`). Non-blocking; cosmetic. Defer to Phase 11 (Editorial Studio UX).
- `getUser()` queries DB on every request with no caching — fine for internal scale; revisit if needed.
- No auth throttling / security headers / CSRF-token yet — Phase 02 scope (origin check exists).

## External dependencies / environment
- Local dev DB via `docker-compose.yml` (Postgres 17 on 127.0.0.1:5434) — Docker was **not running** in the build environment; verification used a temp cluster instead.
- Provider credentials (Meta/LinkedIn) intentionally empty; no live OAuth performed.

## Immediate next task
Phase 02: secure session lifecycle + role-based workspace authorization + negative multi-tenant isolation tests. See `MASTER-PLAN.md` §02.
