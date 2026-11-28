# Production Authentication Checklist (M03)

Date: 2026-11-28 · Owner-executed. Extends `../deployment/RELEASE-CHECKLIST.md` and
`../deployment/PRODUCTION-DEPLOYMENT.md` — this file is the **auth-specific** gate.
No secrets are pasted into Claude; all secret values live only in Vercel / your
password manager.

## 0. Decide the canonical login origin
- [ ] Pick ONE public origin users log in at (e.g. `https://s2s2s.mitterbergerlab.at`
      **or** `https://s2s2s.vercel.app`). Redirect the other to it.
- [ ] This exact value is what `APP_URL` must equal (scheme + host, no trailing path).

## 1. Database
- [ ] A **managed** Postgres exists (Neon / Supabase / Vercel Postgres), not the
      local docker DB.
- [ ] `DATABASE_URL` set in Vercel (Production, and Preview if used). Pooled
      connection string for serverless.
- [ ] Migrations applied against prod: `DATABASE_URL=… npm run db:migrate`
      (run once from a trusted machine; CI proves idempotency).
- [ ] `GET https://<origin>/api/health` → `{"status":"ok","database":"connected"}`.

## 2. Environment variables (Vercel → Production)
- [ ] `APP_URL` = the canonical origin from step 0 (the #1 login failure cause).
- [ ] `ENCRYPTION_KEY` = 64 hex (`openssl rand -hex 32`), stored as a Vercel secret.
      Never rotated in place (invalidates stored provider credentials).
- [ ] `SESSION_COOKIE_SECURE` = `true`.
- [ ] `PUBLISHING_ENABLED` unset/`false` (keep until providers verified + authorized).
- [ ] `TRUST_PROXY_HEADER` = `true` (behind the Vercel proxy) for correct throttling.
- [ ] No auth secret is present in `.env.example`, git, or any committed file.
      (`.env.local` is git-ignored — verified.)

## 3. First user
- [ ] Workspaces + first OWNER seeded (`npm run db:setup`) **or** user provisioned
      (`npm run admin -- provision …`) against the **prod** DB. See
      `INITIAL_USER_PROVISIONING.md`.
- [ ] `SELECT email,status FROM users;` shows at least one `active` user.
- [ ] Temp password rotated after first login.

## 4. Deployment
- [ ] Production build is current (not the stale/placeholder build noted in
      `PRODUCTION-DEPLOYMENT.md`); redeploy after env changes (env edits require a
      new deployment to take effect).
- [ ] The persistent `worker/index.ts` is NOT expected to run on Vercel serverless;
      host it separately or confirm it is not required for login (it is not).

## 5. Login verification (do these in order, at the canonical origin)
- [ ] `/api/health` ok.
- [ ] Correct credentials → `POST /api/auth/login` returns **200**, lands on `/app`,
      and a `s2s2s_session` HttpOnly cookie is set.
- [ ] Wrong password → **401** generic `Invalid credentials`.
- [ ] Rapid repeated failures → **429** (throttle works).
- [ ] If you see **403 `INVALID_ORIGIN`** → `APP_URL` ≠ the origin you browsed; fix
      step 2 and redeploy.
- [ ] Logout (`POST /api/auth/logout`) clears the cookie and session.

## 6. Post-deployment auth checks
- [ ] Reload after login persists the session (no bounce back to `/login`).
- [ ] Unauthenticated `GET /app` redirects to `/login`.
- [ ] `auth.succeeded` / `auth.failed` audit events are recorded (DB audit table).

## 7. Rollback
- [ ] Keep the previous Vercel deployment available for instant rollback
      (Vercel → Deployments → Promote previous).
- [ ] Env changes are reversible: record previous `APP_URL`/flags before editing.
- [ ] A bad first-user can be disabled (`npm run admin -- disable <email>`) or have
      sessions revoked (`recover`) without a redeploy.

## Known non-blockers (do not chase these for the login issue)
- 4 ESLint `no-location-assign-relative-destination` warnings — cosmetic.
- MFA absent — tracked as future in `../engineering/PRODUCTION-READINESS.md`.
