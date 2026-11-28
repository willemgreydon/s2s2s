# Phase 02 — Identity, Authentication, Authorization & Workspace Isolation — Report

Branch `phase-02-identity-isolation`. Date 2026-11-28. Predecessor commit `67a3161`.

## A. Executive result
Phase 02 is **complete and verified**. The Phase 01 custom session auth was
*evolved* (not replaced): user lifecycle, revocable sessions with rotation and
dual lifetimes, a centralized 6-role typed permission model enforced on every
workspace mutation, database-level cross-workspace isolation via composite
foreign keys, DB-backed login throttling, enforced CSP + security headers,
structured security audit events, and an admin onboarding/recovery CLI. The
publishing kill-switch is untouched and still fail-closed. All static gates,
17 unit tests, and 13 adversarial integration tests pass against a real
disposable Postgres. One documented release blocker remains: **MFA**.

## B. Security architecture
See `docs/security/SECURITY.md` (full) and `docs/security/THREAT-MODEL.md`
(ranked threats). Summary:
- **Authentication:** generic-failure login with throttling + audit; scrypt
  passwords; disable-aware.
- **Sessions:** opaque sha256-stored tokens; sliding 7d inactivity + 30d
  absolute cap; rotation on login; revocation on logout/disable/password-change/
  recovery; HttpOnly/Secure/SameSite host-only cookie.
- **Authorization:** `lib/shared/permissions.ts` (role→permission) + single
  server boundary `requirePermission(user, workspace, perm)`. Platform-admin
  modeled separately, not implemented.
- **Isolation:** workspace-scoped queries + composite `(workspace_id,id)` FK
  enforcement on `publication_targets`. No RLS (single pooled role — would be
  bypassed; rationale in SECURITY.md).

## C. Engineering changes
- **Authentication:** `app/api/auth/login` (throttle + audit + disable check);
  `lib/server/throttle.ts` (new); generic failures, bounded input.
- **Sessions:** `lib/server/authz.ts` (new, pure) — `sessionUser`,
  `createSession`, `revokeUserSessions`, lifetimes, rotation; `lib/server/auth.ts`
  slimmed to `next/headers` wrappers re-exporting the pure layer; logout audits.
- **Authorization:** `lib/shared/permissions.ts` (new); `requirePermission`
  wired into content create, approve, publications, accounts (disconnect), oauth
  start; `app/api/members` (new: add/role/remove with final-owner guard).
- **Database:** `db/migrations/0002_identity_isolation.sql` (new) — user status
  + password_changed_at; session lifetime columns; role model + CHECK;
  composite uniques + FKs; `auth_attempts`; widened `events`. Legacy
  cross-workspace data is detected + reported (RAISE/rollback), never
  reassigned. `scripts/setup-db.ts` seeds role `OWNER`.
- **Request security:** enforced same-origin (missing Origin rejected),
  `next.config.ts` CSP + HSTS + headers.
- **Application UX:** `/api/state` returns the caller's role; `Dashboard.tsx`
  hides actions the role lacks (UX only; server re-checks).
- **Onboarding/recovery:** `scripts/admin.ts` (new) + `admin` npm script.
- **Testing:** `tests/authz.test.ts` (unit matrix + CSRF predicate),
  `tests/isolation.integration.ts` (adversarial, real PG), `test:integration`
  script, CI step.
- **Docs:** STATE, MASTER-PLAN, DECISIONS (D8–D16), THREAT-MODEL, SECURITY, this report.

## D. Permission matrix (implemented)
| Permission | OWNER | ADMIN | EDITOR | REVIEWER | PUBLISHER | VIEWER |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| *.read (workspace/content/members/channels/publications/audit) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| content.create / content.update | ✓ | ✓ | ✓ | | | |
| review.decide | ✓ | ✓ | | ✓ | | |
| publications.schedule / publications.cancel | ✓ | ✓ | | | ✓ | |
| channels.manage | ✓ | ✓ | | | | |
| members.manage | ✓ | ✓ | | | | |
| settings.manage | ✓ | | | | | |

## E. Verification matrix
All DB work ran against a throwaway local Postgres 17 cluster (no Docker).

| Verification | Command | Status | Evidence |
|---|---|---|---|
| Typecheck | `npm run typecheck` | **PASS** | clean |
| Lint | `npm run lint` | **PASS** | 0 errors; 7 pre-existing warnings (none new) |
| Unit tests | `npm test` | **PASS** | 17/17 (10 prior + 7 new) |
| Adversarial authz/isolation | `npm run test:integration` | **PASS** | 13/13 on real Postgres |
| Production build | `npm run build` | **PASS** | 14 routes incl. `/api/members` |
| Migrate (fresh) | `npm run db:migrate` | **PASS** | 0001+0002 applied; idempotent re-run no-op |
| Migrate (existing Phase-01 DB) | manual | **PASS** | 0002 over legacy data; `owner`→`OWNER`; data preserved |
| Migrate (inconsistent data) | manual | **PASS** | RAISE + rollback; nothing reassigned |
| Seed | `npm run db:setup` | **PASS** | owner + 3 workspaces, role `OWNER` |
| Admin CLI | `npm run admin -- provision/...` | **PASS** | provisions; secret shown once |
| Worker fail-closed | `npm run worker` (PUBLISHING_ENABLED unset) | **PASS** | "Publishing DISABLED"; claims nothing |
| Remote CI run | GitHub Actions | **UNVERIFIED** | no remote configured; integration step wired in |
| Docker Compose | `docker compose` | **UNVERIFIED** | Docker unavailable in env |

**Test counts:** unit = 17 (7 new authz/CSRF + 10 prior); integration/adversarial
= 13; publishing safety tests retained and passing.

## F. Remaining risks
- **MFA not implemented** — *HIGH* for internet-facing use; documented release
  blocker with extension points (SECURITY.md). Accepted for private release.
- **CSP `script-src 'unsafe-inline'`** — *MEDIUM*; enforced (not report-only),
  nonce rollout is the named follow-up.
- **Remote CI / Docker** — *LOW/UNVERIFIED*; integration tests added to CI but
  not observed running remotely; Compose unverified.
- **No audit retention/pruning** — *LOW*; events grow unbounded; add a retention
  job operationally.
- **`import` route not permission-scoped** — *LOW*; authenticated but
  workspace-agnostic; revisit Phase 06/10.
- **Account-enumeration micro-timing** — *LOW*; generic messages in place;
  residual latency difference accepted for internal release.

## G. Git status
- Branch `phase-02-identity-isolation` off `phase-01-foundation`.
- Working tree changes: new `lib/shared/permissions.ts`, `lib/server/authz.ts`,
  `lib/server/throttle.ts`, `app/api/members/route.ts`, `scripts/admin.ts`,
  `db/migrations/0002_identity_isolation.sql`, `tests/authz.test.ts`,
  `tests/isolation.integration.ts`, 6 new security/impl docs; edits to auth,
  db, routes, worker, next.config, Dashboard, state route, setup-db, package.json,
  ci.yml, STATE/MASTER-PLAN/DECISIONS.
- No remote push. No secrets/dumps committed.

## H. Phase 03 readiness
Phase 03 (immutable content revisions, channel variants, campaigns,
revision-bound approvals) can proceed. Identity/authz dependencies to carry in:
- Reuse `requirePermission` + the permission vocabulary; add `content.*`/
  `review.*` permissions for new revision/approval operations rather than new
  ad-hoc role checks.
- Keep the **composite-FK isolation pattern** for every new workspace-owned
  table (revisions, variants, campaigns, approvals) so cross-workspace binding
  stays impossible at the DB — the Phase-02 `publication_targets` FKs are the
  template.
- Revision-bound approvals should record the acting member + role via `audit()`.
- No blocking identity gap. MFA remains a deployment-time blocker, not a Phase-03
  blocker.
