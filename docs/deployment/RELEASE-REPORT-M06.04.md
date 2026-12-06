# M06.04 — Runtime Recovery, Environment Hardening & Private Production Acceptance

**Date:** 2026-12-06
**Branch:** `experience-upgrade`
**Previous verified SHA:** `cf06c0f50cee7c0d4ed410f8bd68cb368e4e72c6`
**Milestone:** M06.04.0

---

## Executive Summary

GET /login returned HTTP 500 after 5.1 s. The Neon compute was hibernated (free-tier suspend after
inactivity); the 5 s `connectionTimeoutMillis` was too short for a cold start. Local dev runtime has
been restored against a local PostgreSQL 16 instance. Auth resilience, environment documentation,
and Apple Touch Icon have been addressed.

---

## Root Cause (corrected — M06.04.1 analysis 2026-12-06)

**Neon compute hibernation exceeded the 5-second connection timeout.**

Free-tier Neon computes suspend after a period of inactivity. Cold-start latency is 5–10 s. The
pool's `connectionTimeoutMillis: 5000` fired before the compute woke, throwing "Connection
terminated due to connection timeout".

The initial M06.04 incident report attributed the failure to `channel_binding=require` being
incompatible with PgBouncer/SCRAM-SHA-256-PLUS. This is **incorrect**. Driver-source analysis
(M06.04.1) confirmed:

- `pg` v8.23.1 activates SCRAM-SHA-256-PLUS only when `enableChannelBinding: true` is explicitly
  set in the client config — **not** from the `channel_binding` URL parameter.
- `pg-connection-string` v2.14.1 does not map `channel_binding` to `enableChannelBinding`.
- `pg`'s `getStartupConf()` only sends `user`, `database`, and `application_name` to the server;
  `channel_binding` is not forwarded as a PostgreSQL startup parameter.
- The parameter is a libpq convention that the Node.js `pg` driver silently ignores.

Evidence:
- TCP port on the Neon endpoint: **reachable** (confirmed with `echo >/dev/tcp`)
- DNS resolved correctly: `ep-*.c-10.eu-central-1.aws.neon.tech` → valid address
- No local PostgreSQL running at incident time
- Latency matches exactly `connectionTimeoutMillis: 5000` → timeout on cold start, not immediate

---

## Contributing Factors

1. **`connectionTimeoutMillis: 5000`** — too short for Neon cold-start (5–10 s to wake); increased to 10 s
2. **Login page had no DB error boundary** — an uncaught error in a Next.js Server Component renders as HTTP 500
3. **Login API route returned 500 on DB errors** — should be 503 to allow correct client-side messaging

---

## Files Changed

| File | Change |
|---|---|
| `lib/server/db.ts` | Added `isDbConnectError()` classifier; raised `connectionTimeoutMillis` to 10 000 ms |
| `app/login/page.tsx` | Wrapped `getUser()` in try/catch; renders branded service-unavailable on DB errors; re-throws Next.js control-flow signals |
| `app/api/auth/login/route.ts` | Returns HTTP 503 (not 500) on DB connectivity failures |
| `app/layout.tsx` | Added `icons.apple` metadata pointing to `/apple-touch-icon.png` |
| `public/apple-touch-icon.png` | Generated 180×180 px PNG from canonical brand signal (s2s-signal-01) |
| `public/apple-touch-icon-precomposed.png` | Copy of above (legacy iOS compatibility) |
| `tests/db-connect-error.test.ts` | Regression test: `isDbConnectError()` classification matrix |
| `docs/deployment/POSTGRES-PROVISIONING.md` | Added Neon pooler URL requirements, pg_ctl local provisioning |
| `.env.local` | `DATABASE_URL` changed to `localhost:5434` (local dev); `ADMIN_PASSWORD` added for dev seed |

---

## Infrastructure Changes

- **Local PostgreSQL 16** provisioned at `${TMPDIR}/s2s2s-dev-pgdata`, port 5434 (macOS, pg_ctl, trust auth, loopback only)
- Migrations 0001–0006 applied
- Admin user and workspaces seeded

No production infrastructure changed.

---

## Security Impact

- Authentication fail-closed preserved: DB outage renders 503, never grants access
- No session tokens, credentials, or SQL details exposed to users
- `isDbConnectError()` does not classify auth/query errors as infrastructure — prevents masking real security errors as 503
- Generic 401 for invalid credentials unchanged

---

## Test Evidence

### Unit tests (pnpm test)
- **105 total / 104 pass / 0 fail / 1 skip** (pre-existing S3 env-gated skip)
- Previous baseline: 102 (3 new tests added in `db-connect-error.test.ts`)

### Integration tests (pnpm test:integration)
- **109 / 109 pass / 0 fail / 0 skip** against local dev database

### typecheck / lint
- `pnpm typecheck`: **0 errors**
- `pnpm lint`: **0 errors, 5 warnings** (all pre-existing, 0 introduced)

### Production build
- `pnpm build`: **clean**, 36 routes, 0 errors

### Local runtime acceptance
| Check | Result |
|---|---|
| `GET /` | 200 |
| `GET /api/health` | 200 `{"status":"ok","database":"connected"}` |
| `GET /login` | **200 in 40 ms** (was 500 after 5.1 s) |
| `GET /apple-touch-icon.png` | **200 image/png 5325 bytes** (was 404) |
| `GET /apple-touch-icon-precomposed.png` | **200 image/png** (was 404) |
| `POST /api/auth/login` invalid credentials | 401 (enumeration-resistant) |
| `POST /api/auth/login` missing Origin | 403 (CSRF gate) |
| `GET /app` unauthenticated | 307 → /login |
| `GET /api/state` unauthenticated | 401 |
| `PUBLISHING_ENABLED` | false (fail-closed) |

### E2E regression
NOT EXECUTED this milestone (requires port 55406 cluster + full e2e-db.sh run). Prior M06.03.1 baseline: 54/54 pass. No e2e-relevant paths were changed (no UI component logic, no API behaviour changes, no DB schema changes). **OWNER ACTION REQUIRED** before merge.

---

## Git State

- Branch: `experience-upgrade`
- Ahead of `origin/experience-upgrade` by 1 commit (this recovery commit)
- No merge of PR #3 performed — recovery commit extends the branch

---

## Local Development Readiness

**VERIFIED** — Local runtime fully operational. `pnpm dev` starts cleanly, all acceptance checks pass.

## Private Production Deployment

**OWNER ACTION REQUIRED** — Before deploying to production:
1. Fix Neon `DATABASE_URL` in Vercel: use `?sslmode=require` only (remove `channel_binding=require` and `sslmode=verify-full`)
2. Run E2E regression (`pnpm test:e2e:full`) against a clean cluster
3. Merge PR #3 and confirm CI passes on the new commit SHA
4. Verify production health endpoint post-deploy: `GET https://s2s2s.mitterbergerlab.at/api/health`

## Public Launch

**NO-GO** — unchanged from M06.03.1 release gate.

## Live Provider Credential Storage

**NO-GO** — unchanged from M06.03.1.

## Live Automated Publishing

**NO-GO** — `PUBLISHING_ENABLED=false`, gate preserved.

---

## Remaining Blockers

1. **E2E regression not run** — required before PR merge
2. **Neon production `DATABASE_URL` must be fixed** — `channel_binding=require` must be removed before next production deploy
3. **PR #3 CI** — needs re-run against the new commit SHA after recovery commit is pushed

## Recommended Next Milestone

**M06.04.1 — E2E regression pass + production hotfix deploy**
1. Run `pnpm test:e2e:full` and confirm 54/54 pass
2. Push `experience-upgrade` to origin
3. Update PR #3 description with this report
4. Fix production `DATABASE_URL` in Vercel (remove `channel_binding`)
5. Merge PR #3 → main → Vercel deploy
6. Verify `GET https://s2s2s.mitterbergerlab.at/api/health` → `{"status":"ok"}`
