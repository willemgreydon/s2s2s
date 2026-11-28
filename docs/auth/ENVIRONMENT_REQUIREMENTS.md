# Environment Requirements — Authentication (M03)

Date: 2026-11-28 · **No secret values appear in this file.**

This is the **auth-focused** view: only the variables that can make login succeed
or fail, and the exact failure each causes. The canonical, code-verified inventory
is `../../.env.example`; the full per-environment matrix is
`../deployment/ENVIRONMENT-REGISTRY.md`. This file does not restate them — it maps
variables to login behavior.

## Variables that affect login

| Variable | Env | Required | Login impact if wrong/missing | Where to set (prod) |
|---|---|---|---|---|
| `DATABASE_URL` | Dev/Preview/Prod | ✅ | DB unreachable → login **500**, `/api/health` **503** | Vercel env + managed Postgres |
| `APP_URL` | Dev/Preview/Prod | ✅ | ≠ browsed origin → login **403** (`INVALID_ORIGIN`) before creds checked | Vercel env = exact public login origin |
| `SESSION_COOKIE_SECURE` | Prod/Preview `true`, Dev `false` | ✅ | In prod, scripts/worker refuse to start if not `true`; over plain HTTP a `true` cookie won't be stored | Vercel env |
| `ENCRYPTION_KEY` | all | ✅ | Not on the login path, but required for the app to run and for provider credentials; 64 hex | Vercel env (managed secret) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | used only by `db:setup` | 🔒 | If unset you cannot seed the first admin via `db:setup`; password must be ≥16 chars | Set only for the one-time seed, then remove |
| `TRUST_PROXY_HEADER` | Prod behind Vercel | ⬜ | Affects throttle bucketing only (set `true` behind the Vercel proxy); wrong value can over/under-throttle | Vercel env |

`PUBLISHING_ENABLED`, `META_*`, `LINKEDIN_*`, and all `MEDIA_*` variables do **not**
affect login — leave `PUBLISHING_ENABLED` unset/`false` until provider config is
verified and explicitly authorized.

## Validation behavior (verified)

- `loadServerEnv()` (`lib/server/env.ts`) validates `DATABASE_URL` (must be a
  `postgres` URL), `APP_URL` (must be a URL), `ENCRYPTION_KEY` (64 hex), and in
  production **requires** `SESSION_COOKIE_SECURE==='true'`. It throws a clear error
  naming the offending variable **without printing its value**.
- `loadServerEnv()` is called by `scripts/migrate.ts`, `scripts/setup-db.ts`,
  `scripts/admin.ts`, and the worker — i.e. the server **fails safely at startup**
  for migrate/seed/worker. **Gap:** the Next.js request path (login route) does not
  call it, so a missing `APP_URL` in the running web app degrades silently to the
  localhost fallback instead of failing loudly. Owner mitigation: always set
  `APP_URL` in Vercel for every environment that serves the app.

## Public vs server-only

There are intentionally **no `NEXT_PUBLIC_*`** auth variables — nothing auth-related
is exposed to the browser bundle (`lib/server/env.ts` header comment). All of the
above are server-only.

## OAuth callback (not login, but origin-coupled)

The OAuth callback URL is derived from `APP_URL` only (never a Host header):
`{APP_URL}/api/oauth/callback`. Registering the wrong origin here breaks provider
connection, not login — but it is the same `APP_URL` value, so fixing login's
`APP_URL` keeps them consistent. See `../integrations/OAUTH-CALLBACK-REGISTRY.md`.
