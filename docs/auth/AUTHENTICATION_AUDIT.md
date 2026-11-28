# Authentication Audit (M03)

Date: 2026-11-28 · Branch: `experience-upgrade` · Scope: read-only audit of the
*actual* implementation. No code was changed to produce this document.

> Companion docs: `AUTHENTICATION_ROOT_CAUSE.md`, `ENVIRONMENT_REQUIREMENTS.md`,
> `INITIAL_USER_PROVISIONING.md`, `PRODUCTION_AUTHENTICATION_CHECKLIST.md`.
> Canonical security model: `../security/SECURITY.md`.

## Provider: custom, first-party, over Postgres

There is **no third-party auth provider** (no NextAuth/Auth.js, Supabase Auth,
Clerk, or Auth0 in `package.json`). Authentication is a small, first-party
implementation backed directly by Postgres (`pg`). This audit found it
**correct and secure**; the login failure is a configuration/provisioning
problem, not a code defect (see root-cause doc).

## Request flow (verified against source)

1. **Client** — `components/LoginForm.tsx` POSTs JSON `{email,password}` to the
   same-origin relative path `/api/auth/login`; on any non-OK response it shows
   the generic text `Invalid credentials`, on success navigates to `/app`.
2. **Route** — `app/api/auth/login/route.ts` (`runtime=nodejs`):
   - `assertSameOrigin()` — CSRF defense; compares the request `Origin` header to
     `new URL(APP_URL).origin`. **A mismatch throws `INVALID_ORIGIN` (403) before
     credentials are ever checked.**
   - Zod-validates `{email: email()≤320, password: string 1..4096}`; invalid → 401.
   - Throttle check (`assertNotThrottled`) → 429 on lockout.
   - `SELECT id,password_hash,status FROM users WHERE email=$1`.
   - `ok = user exists AND status='active' AND scrypt verify`. Any failure → one
     generic 401 (no account enumeration). Success → clear throttle, issue fresh
     session, `auth.succeeded` audit.
3. **Session** — `lib/server/authz.ts` + `lib/server/auth.ts`:
   - Token = 32 random bytes hex; only `sha256(token)` stored in `sessions`.
   - Session-fixation defense: any presented token is deleted before a new one is
     issued (`newSession`).
   - Cookie `s2s2s_session`: HttpOnly, `Secure` iff `SESSION_COOKIE_SECURE==='true'`,
     SameSite=Lax, Path=/, `maxAge=30d`.
   - Validity requires BOTH `expires_at` (7-day sliding inactivity) AND
     `absolute_expires_at` (30-day hard cap) in the future, `users.status='active'`,
     and `session.created_at >= users.password_changed_at` (password change revokes).
4. **Route guards** — no `middleware.ts`. Protection is per-page/route: `app/app/page.tsx`
   calls `getUser()` and `redirect('/login')` when absent; `app/login/page.tsx`
   redirects to `/app` when already authenticated. API routes call `requireUser()` /
   `requirePermission()` from the authz layer.

## Authorization model

- Roles: `OWNER, ADMIN, EDITOR, REVIEWER, PUBLISHER, VIEWER` (`lib/shared/permissions.ts`,
  enforced at the DB via `memberships_role_chk`, migration `0002`).
- `requirePermission(userId, workspaceId, permission)` = active membership + role
  grants the permission. A workspace id in a request is never proof of access.
- Tenant isolation is defense-in-depth: composite `UNIQUE (workspace_id, id)` +
  composite FKs on `publication_targets` (migration `0002`) prove content/account
  share the target's workspace at the DB level.
- Last-owner guard: `withLastOwnerGuard` (serialized `FOR UPDATE`) forbids removing
  or demoting a workspace's last active OWNER.

## Credentials & crypto

- Password hash: `scrypt:<salt-hex>:<hash-hex>`, 16-byte salt, 64-byte output,
  constant-time compare (`timingSafeEqual`). Self-describing prefix allows a future
  rehash-on-login to Argon2id. (`lib/server/security.ts`)
- Stored provider credentials use AES-256-GCM with `ENCRYPTION_KEY` (64 hex);
  not on the login path.

## Bootstrap / provisioning (already present)

- `npm run db:setup` (`scripts/setup-db.ts`): migrate + seed first admin from
  `ADMIN_EMAIL`/`ADMIN_PASSWORD` (password must be ≥16 chars and not start with
  `REPLACE_`), and create workspaces `mitterbergerlab`, `sixfoldos`, `thinkingos`
  with OWNER membership. Idempotent.
- `npm run admin -- provision <email> <workspaceSlug> <ROLE>` (`scripts/admin.ts`):
  creates the user if absent with a generated one-time password printed once,
  upserts membership. Also `recover`, `disable`, `enable`. Requires the workspace
  slug to already exist.

Both satisfy brief §D5 requirements (no hardcoded passwords, no permanent bootstrap
endpoint, no unauthenticated admin creation, no startup auto-provisioning, secrets
not logged, idempotent, role-validated, transactional).

## Security properties confirmed present

Generic errors (no enumeration) · login throttling + lockout · same-origin CSRF ·
session fixation defense · HttpOnly/Secure/SameSite cookie · sliding + absolute
session expiry · password-change session revocation · last-owner protection ·
DB-level tenant isolation · scrypt with constant-time compare · prod env refuses
insecure cookie (`loadServerEnv`).

## Gaps / notes (not login blockers)

- `loadServerEnv()` validates `APP_URL`/`SESSION_COOKIE_SECURE` but is only called
  by scripts/worker, **not** on the Next.js request path. The login route reads
  `process.env.APP_URL` directly and silently falls back to `http://localhost:3000`
  when unset — this is the production-origin failure mode (see root-cause).
- No MFA (documented as future in `../engineering/PRODUCTION-READINESS.md`).
- `app/api/accounts/route.ts` exists; confirm it is not an unauthenticated user-
  creation path before production (checklist item).

## Verification evidence

- `npm run typecheck` → exit 0 (2026-11-28).
- `npm run lint` → 0 errors, 4 pre-existing `no-location-assign-relative-destination`
  warnings (unrelated to auth).
- DB-backed tests (`authz.test.ts`, integration suites) require a running Postgres
  (`docker compose up -d postgres`); not run in this session (no local DB, Docker
  start deferred pending approval).
