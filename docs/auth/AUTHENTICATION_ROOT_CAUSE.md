# Authentication Root-Cause Analysis (M03)

## VERIFIED 2026-11-29 (production + DB probed, read-only)

**Confirmed root cause = H3: the production runtime cannot reach the database.**
`GET https://s2s2s.mitterbergerlab.at/api/health` → **503 `{"status":"degraded",
"database":"unavailable"}`**. Every DB-touching request (including login) therefore
throws → login returns **500**, and the client `LoginForm` historically relabeled
any non-OK response as "Invalid credentials" — which is why the operator saw a
credentials error for an infrastructure failure. Cause: Vercel **production env is
not correctly configured** (`DATABASE_URL` missing/wrong; also set `ENCRYPTION_KEY`,
`APP_URL=https://s2s2s.mitterbergerlab.at`, `SESSION_COOKIE_SECURE=true`,
`PUBLISHING_ENABLED` unset/false), or the deployment is not wired to the prod DB.
The correct values already exist in local `.env.local` (its `DATABASE_URL` points to
the Neon **production** branch pooler and works locally).

**H2 is RESOLVED, not the cause.** Neon project `lingering-wave-65234277`, branch
`production` (`br-dry-block`, default/primary, endpoint `ep-soft-surf-bhiqoig0` —
the one in `.env.local`) contains `claus.nisslmueller@gmail.com`: **status `active`,
scrypt hash present, created 2026-11-29 09:58 UTC**. The separate non-default `test`
branch (`br-bitter-cherry`, `ep-shy-shadow`) holds 15 synthetic `@t.example`
integration accounts and **no owner** — no split-brain between local CLI and the
default branch. So once Vercel reaches the production branch, the owner can sign in
(with the password set at provisioning, or after `npm run admin -- recover`).

**Fix shipped in code (symptom mask only, NOT the incident fix):** `LoginForm` now
distinguishes 401 (generic "Invalid email or password.", still enumeration-resistant)
from 429 (throttled) from 5xx ("Sign-in is temporarily unavailable.") from a network
throw ("Could not reach the server."). Deploying this does **not** restore login —
the operator must fix Vercel env + redeploy first.

Original pre-probe analysis (hypotheses H1–H5) retained below for reference.

---

Date: 2026-11-28 · Status: **hypotheses ranked from code evidence; production NOT
probed** (live production checks require owner approval). The owner's hypothesis
("initial users not provisioned") is plausible but is **not** the only, nor the
most likely, cause.

## How a failed login manifests, by cause

The UI always shows the same generic `Invalid credentials`, so **diagnose by HTTP
status of `POST /api/auth/login` (browser DevTools → Network), not by the UI text**:

| Status | Response body | Meaning | Most likely cause |
|---|---|---|---|
| **403** | `{"error":"INVALID_ORIGIN"}` | Same-origin check failed | `APP_URL` ≠ the origin you're browsing (H1) |
| **401** | `{"error":"Invalid credentials"}` | No matching active user, or wrong password | No user provisioned / wrong password (H2) |
| **429** | `{"error":"Invalid credentials"}` | Throttled | Too many recent attempts |
| **500** | `{"error":"Internal server error"}` | Unhandled (usually DB) | `DATABASE_URL` wrong / DB unreachable (H3) |
| **503** at `/api/health` | `{"status":"degraded"}` | DB down | Same as H3 |

`GET /api/health` is a safe, non-secret production probe for H3.

## Ranked hypotheses

### H1 — `APP_URL` origin mismatch → 403 on every login (STRONG, often overlooked)
`assertSameOrigin()` rejects the login POST with 403 **before credentials are
checked** whenever the browser `Origin` ≠ `new URL(APP_URL).origin`.
Evidence this is likely here:
- `docs/deployment/ENVIRONMENT-REGISTRY.md` sets prod `APP_URL =
  https://s2s2s.mitterbergerlab.at`, and `docs/deployment/PRODUCTION-DEPLOYMENT.md`
  names that custom domain as the target. **You are reporting the problem at
  `https://s2s2s.vercel.app`.** If `APP_URL` is the mitterbergerlab domain (or
  unset → `http://localhost:3000`), logging in via the `.vercel.app` URL yields a
  403 every time.
- Fix: set `APP_URL` in Vercel to the **exact** public origin you actually use to
  log in, and use that same origin in the browser. If you use both the `.vercel.app`
  and custom domains, pick one canonical login origin (redirect the other).

### H2 — No users / no workspace in the production DB → 401 (owner's hypothesis)
The only ways to create a user are `db:setup` or `admin provision`; neither runs
automatically on Vercel. If neither was run against the **production** database,
there are zero users and every login is a legitimate 401. Note `admin provision`
also needs the target **workspace** to exist first (so `db:setup`, which seeds the
three workspaces, is the natural first step). See `INITIAL_USER_PROVISIONING.md`.

### H3 — `DATABASE_URL` missing/unreachable, or migrations never applied → 500/503
Vercel serverless needs a managed Postgres (Neon/Supabase/Vercel Postgres). The
`docker-compose.yml` Postgres is local-only. If prod `DATABASE_URL` is absent or
unreachable, or `db:migrate` was never run against it, login (and `/api/health`)
fail. Verify with `GET /api/health`.

### H4 — Cookie not persisted → appears to "log in then bounce back"
If login returns 200 but the cookie is not stored, `/app` redirects back to
`/login`. Causes: `SESSION_COOKIE_SECURE` not `true` is fine over HTTPS; the real
risks are an `APP_URL` host that differs from the browsed host (host-only cookie),
or serving over plain HTTP. `loadServerEnv()` forces `SESSION_COOKIE_SECURE='true'`
in production for scripts/worker, but the Next request path does not call it.

### H5 — Stale deployment
`docs/deployment/PRODUCTION-DEPLOYMENT.md` states external deploy steps were
"prepared, not executed." The `.vercel.app` URL may be an old/placeholder build, or
not wired to the intended DB/env at all. Confirm the current production deployment
and its env in the Vercel dashboard.

## Locally reproducible vs production-only

- **Locally reproducible** (recommended before touching prod): start Postgres,
  migrate, seed, run `npm run dev`, and test both correct and incorrect logins, plus
  an intentional `APP_URL` mismatch to see the 403. Procedure in
  `INITIAL_USER_PROVISIONING.md` §"Local reproduction".
- **Production-only** confirmation (H1/H3/H5) requires reading the Vercel env and
  the login response status — owner-executed; see
  `PRODUCTION_AUTHENTICATION_CHECKLIST.md`.

## Recommended diagnosis order

1. Open DevTools → Network, attempt login at the production URL, read the status.
2. 403 → fix `APP_URL` (H1). 401 → provision a user (H2). 500/503 → fix DB (H3).
3. Confirm with `GET /api/health` and a second login attempt.
