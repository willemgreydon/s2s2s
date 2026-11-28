# s2s2s — Implementation State

> Read this + `MASTER-PLAN.md` before making changes. Keep confirmed facts separate from assumptions.

- **Current phase:** 02 — Identity & Workspace Isolation (**done**, verified)
- **Last completed phase:** 02 — Identity & Workspace Isolation
- **Working branch:** `phase-02-identity-isolation`
- **Date:** 2026-11-28

## Verified capabilities (ran and observed this phase)
- `npm run typecheck` — passes.
- `npm run lint` — passes (0 errors; 7 pre-existing non-blocking warnings; none introduced this phase).
- `npm test` — **17** unit tests pass (10 prior incl. fail-closed publishing proofs + 7 new: role/permission matrix, CSRF same-origin predicate).
- `npm run test:integration` — **13** adversarial tests pass against a real disposable Postgres (sessions, vertical/horizontal authz, DB composite-FK cross-workspace rejection, duplicate/invalid-role constraints, final-owner protection).
- `npm run build` — production build passes; all 14 routes compile (incl. new `/api/members`).
- `npm run db:migrate` — applies `0001` + `0002`; idempotent re-run is a no-op; checksum integrity enforced.
  - Fresh DB: both migrations apply cleanly.
  - **Existing Phase-01 DB**: `0002` applied over legacy data; `role='owner'`→`'OWNER'`, `status='active'` defaulted, user/workspace rows preserved.
  - **Inconsistent legacy data**: a cross-workspace `publication_targets` row causes `0002` to RAISE and roll back (migration not recorded, nothing reassigned) — reports, never repairs.
- `npm run db:setup` — seed idempotent; owner + 3 workspaces each with role `OWNER`.
- `npm run admin -- provision|recover|disable|enable` — admin identity CLI; generated credential printed once, never persisted/logged.
- Worker boots **"Publishing DISABLED (fail-closed)"** with `PUBLISHING_ENABLED` unset; claims nothing. Kill-switch intact.

All DB/runtime checks ran against a throwaway local Postgres 17 cluster (no Docker required).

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

## Immediate next task
Phase 03 — Content Domain Architecture (immutable revisions, channel variants, campaigns, revision-bound approvals). See `MASTER-PLAN.md` §03 and `PHASE-02-REPORT.md` §H for identity/authz dependencies to carry in.
