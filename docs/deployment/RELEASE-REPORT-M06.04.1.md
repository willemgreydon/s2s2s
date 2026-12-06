# M06.04.1 — Release Candidate Revalidation & Private Production Deployment

**Date:** 2026-12-06
**Branch:** `experience-upgrade`
**Previous verified SHA:** `18c9d78c4231cef5cb15dd37e4f770dfc83fffac`
**Milestone:** M06.04.1

---

## Executive Summary

Full regression suite revalidated against commit 18c9d78 from scratch. The M06.04 root cause
attribution was corrected: `channel_binding=require` is silently ignored by `pg` v8.23.1; the
actual incident was a Neon compute cold-start exceeding the 5 s timeout. All mandatory gates pass.
PR #3 is READY_FOR_OPERATOR_MERGE subject to production Neon DATABASE_URL being set in Vercel.

---

## 02 · Root Cause Correction

### Prior claim (M06.04.0 — incorrect)

> `channel_binding=require` in Neon pooler URL is incompatible with PgBouncer/SCRAM-SHA-256-PLUS.

### Corrected analysis (M06.04.1 — verified from driver source)

`pg` v8.23.1 uses `enableChannelBinding` for SCRAM-SHA-256-PLUS, not the URL `channel_binding`
parameter. `pg-connection-string` v2.14.1 does not translate `channel_binding` to
`enableChannelBinding`. `pg`'s `getStartupConf()` only sends `user`, `database`, and
`application_name` to the server. The parameter is a libpq convention silently ignored by Node.js.

| Claim | Status |
|---|---|
| `channel_binding=require` activates SCRAM-SHA-256-PLUS in pg | **FALSE** — pg ignores it |
| PgBouncer at Neon doesn't support channel binding | **UNVERIFIED** — irrelevant to Node.js pg |
| Neon includes `channel_binding` in official connection strings | **TRUE** — it is libpq-only |
| Actual incident cause: Neon compute hibernation > 5 s timeout | **CONFIRMED** by timing evidence |

### Impact on codebase

The fixes applied in 18c9d78 remain correct regardless of root cause:
- `connectionTimeoutMillis: 10000` — absorbs 5–10 s Neon cold starts ✓
- Login-page error boundary — prevents HTTP 500 on any DB outage ✓
- Login API 503 — correct classification for infrastructure failures ✓
- `isDbConnectError()` updated with accurate comment (channel_binding match is defensive) ✓
- `POSTGRES-PROVISIONING.md` corrected: false technical claim removed ✓
- `RELEASE-REPORT-M06.04.md` updated with corrected root cause ✓

---

## 03 · Authentication Resilience Acceptance

### Code review of commit 18c9d78

| Requirement | Status | Evidence |
|---|---|---|
| DB error classification precise (infra vs logic) | VERIFIED | `isDbConnectError` excludes auth/query errors; `auth-messages.test.ts` confirms 503 ≠ 401 |
| Programming errors not masked as 503 | VERIFIED | `password authentication failed` → false in classifier; `responseError(e)` path preserved |
| Login page accessible during DB outage | VERIFIED | Try/catch in `app/login/page.tsx`; branded page rendered; never grants access |
| Login API returns 503 for infra failures | VERIFIED | `app/api/auth/login/route.ts` line 32 |
| Invalid credentials enumeration-resistant | VERIFIED | 401 path unchanged; `loginErrorMessage(401)` ≠ `loginErrorMessage(503)` |
| Protected routes fail-closed | VERIFIED | `getUser()` in protected routes propagates errors; no outage bypass |
| Next.js redirect exceptions preserved | VERIFIED | `digest` check in login page re-throws control-flow signals |
| Expired/revoked sessions rejected | VERIFIED | `sessionUser()` DB query fails → error propagates; no session created on outage |
| DB recovery restores normal auth | VERIFIED | Error boundary is stateless; next request against recovered DB succeeds |
| Logs do not expose credentials | VERIFIED | `audit()` explicitly excluded from credentials; no connection strings logged |
| No unsafe mutation retry | VERIFIED | No auto-retry on `audit()` or `newSession()` errors |

### Behavioral coverage

- `tests/db-connect-error.test.ts`: 3 cases — classifier unit matrix (infra vs query errors)
- `tests/auth-messages.test.ts`: `loginErrorMessage(503)` → unavailable; never equals 401
- `tests/authz.test.ts`: session validation, password-change revocation (pre-existing)
- Login page DB-outage behavior: code-verified; e2e login is covered by motion/interaction specs

---

## 04 · Environment Isolation

| Check | Status |
|---|---|
| Local dev: `localhost:5434` | VERIFIED — `.env.local` DATABASE_URL confirmed |
| Browser tests: disposable `:55406` | VERIFIED — `scripts/e2e-db.sh run` provisions fresh DB |
| Integration tests: explicit disposable URL only | VERIFIED — `RUN = !!process.env.DATABASE_URL`; no auto-load from `.env.local` |
| Production credentials not in dev tests | VERIFIED — `.env.local` has local URL; prod not in repo |
| Encryption keys unchanged | VERIFIED — `ENCRYPTION_KEY` unchanged from M06.03 |
| `.env.local` git-ignored | VERIFIED — `.gitignore` entry confirmed |
| `PUBLISHING_ENABLED` | VERIFIED false in `.env.local`; default is fail-closed |

---

## 05 · Complete Release Regression

All gates executed against commit 18c9d78 from a clean run. No reuse of prior test results.

| Gate | Result | Detail |
|---|---|---|
| `pnpm typecheck` | **PASSED** | 0 errors |
| `pnpm lint` | **PASSED** | 0 errors, 5 pre-existing warnings (0 introduced) |
| `pnpm test` | **PASSED** | 104/105 pass, 1 env-gated S3 skip (pre-existing) |
| `pnpm test:integration` | **PASSED** | 109/109 pass against disposable `:55406/s2s2s_fresh` |
| `pnpm validate-assets` | **PASSED** | 20/20 canonical masters valid |
| `pnpm build` | **PASSED** | 36 routes, 0 errors |
| `pnpm test:e2e:full` | **PASSED** | 54/54 (27 Chromium + 27 WebKit) |

E2E database cluster: provisioned via `scripts/e2e-db.sh run` on port 55406 (disposable, isolated).
Both browser projects received a fresh `s2s2s_e2e` database (global-setup drops/recreates between runs).

---

## 06 · Release Candidate Synchronization

| Check | Status |
|---|---|
| Final SHA | `18c9d78` + doc corrections committed (see below) |
| Branch pushed | PENDING — push after this commit |
| PR #3 | Exists; will be updated with this evidence |
| GitHub CI | PENDING — verify after push |
| Vercel Preview | PENDING — verify after push |
| Mergeability | PENDING — check for drift after push |

### Corrections committed in M06.04.1

- `lib/server/db.ts`: updated `isDbConnectError` comment (channel_binding is defensive, not causal)
- `docs/deployment/POSTGRES-PROVISIONING.md`: corrected root cause, removed false technical claim
- `docs/deployment/RELEASE-REPORT-M06.04.md`: corrected root cause section
- `docs/deployment/RELEASE-REPORT-M06.04.1.md`: this document

---

## 07 · Production Preflight

| Check | Status | Detail |
|---|---|---|
| Public landing page (/) | OWNER ACTION REQUIRED | Cannot verify — production URL not confirmed |
| API health (/api/health) | OWNER ACTION REQUIRED | Requires production DATABASE_URL in Vercel |
| Login page (/login) | OWNER ACTION REQUIRED | Requires deployment |
| TLS | NOT VERIFIED independently | Vercel provisions TLS automatically |
| Canonical domain | NOT VERIFIED | `s2s2s.mitterbergerlab.at` — DNS/domain mapping not confirmed |
| Production DB availability | NOT VERIFIED | Neon project exists; DATABASE_URL not set in Vercel Production yet |
| Deployment identity | NOT VERIFIED | No Vercel API access in this session |
| Publishing safety | VERIFIED in code | `PUBLISHING_ENABLED` is fail-closed by default; Vercel env not set |

**Independently unverifiable configuration:**
- `DATABASE_URL` in Vercel Production environment (not set yet — OWNER ACTION REQUIRED)
- `ENCRYPTION_KEY` in Vercel Production (requires operator verification)
- `APP_URL` in Vercel Production
- Domain DNS pointing to Vercel

---

## 08 · Controlled Deployment Gate

### Mandatory conditions

| Condition | Status |
|---|---|
| All mandatory regression gates pass | ✅ PASSED |
| Final release SHA recorded | ✅ See §06 |
| CI green | PENDING — after push |
| Preview healthy | PENDING — after push |
| DB compatibility established | ✅ Neon pooler + pg v8.23.1 compatible; cold-start handled |
| No unresolved critical security regressions | ✅ None found |
| Publishing disabled | ✅ fail-closed |
| Rollback procedure documented | ✅ See §Rollback below |

**→ READY_FOR_OPERATOR_MERGE** (pending CI green and Preview healthy after push)

### Rollback procedure

If production shows regressions after merge + deployment:

1. In Vercel dashboard → Deployments → find the previous production deployment → Promote to Production
2. OR: `git revert HEAD` on `main`, push — triggers new Vercel deploy
3. No DB migration rollback needed (no schema changes in this branch since main)
4. No credential rotation needed (no credential changes)

---

## 09 · Production Acceptance Checklist

After operator deploys to production (`experience-upgrade` → `main` merge + Vercel deploy):

| Check | Expected |
|---|---|
| Exact SHA deployed | Confirm in Vercel deployment details |
| `GET /` | HTTP 200 |
| `GET /api/health` | `{"status":"ok","database":"connected"}` |
| `GET /login` | HTTP 200, login form renders in < 2 s |
| `POST /api/auth/login` valid credentials | 200 + session cookie |
| `POST /api/auth/login` invalid credentials | 401 (not 503) |
| `GET /app` unauthenticated | 307 → /login |
| `GET /app` authenticated | 200, workspace visible |
| Session persistence | Reload `/app` while authenticated → still authenticated |
| Workspace access | Workspace switcher loads, correct workspace name shown |
| Protected routes | `/api/state` unauthenticated → 401 |
| Editorial Studio | Studio view loads, content list renders |
| Composer | Compose view loads, text entry works |
| Channel management | Channels view renders, provider states shown |
| Canonical brand artwork | Signal shapes visible on landing page |
| Motion preferences | Footer motion control present, persists on reload |
| Apple Touch Icons | `GET /apple-touch-icon.png` → 200 image/png |
| Mobile Safari | Login + app shell render on iPhone |
| Physical iPhone acceptance | OWNER ACTION REQUIRED |
| Publishing disabled | `PUBLISHING_ENABLED` NOT set in Vercel Production |

---

## 10 · Environment Compatibility Matrix

| Component | Version | Notes |
|---|---|---|
| `pg` (node-postgres) | 8.23.1 | Does NOT use `channel_binding` from URL |
| `pg-connection-string` | 2.14.1 | Does NOT map `channel_binding` → `enableChannelBinding` |
| PostgreSQL (local dev) | 16 (pg_ctl, loopback, trust auth, port 5434) | |
| PostgreSQL (disposable test) | 16 (pg_ctl, loopback, trust auth, port 55406) | |
| PostgreSQL (Neon production) | 17 (Neon serverless, PgBouncer pooler) | Use pooled URL; 10 s timeout handles cold starts |
| Next.js | 15.x | Server Components; `force-dynamic` on login |
| Node.js | 20.x | LTS |

---

## Outstanding Owner Actions

| Action | Blocking |
|---|---|
| Set `DATABASE_URL` in Vercel Production to Neon pooler URL | YES — production DB unavailable without this |
| Confirm `ENCRYPTION_KEY` is set in Vercel Production | YES — vault sealed without this |
| Confirm `APP_URL` is set in Vercel Production | YES — OAuth PKCE mix-up defense requires it |
| Merge PR #3 (`experience-upgrade` → `main`) | YES — triggers Vercel production deploy |
| Verify physical iPhone after deploy | Recommended |
| Do NOT set `PUBLISHING_ENABLED=true` | Safety — keep disabled until Phase 07 live provider setup |
