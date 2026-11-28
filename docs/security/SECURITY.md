# s2s2s — Security Reference (Phase 02)

Operational security model for the private internal release. See
`THREAT-MODEL.md` for ranked threats and `../implementation/DECISIONS.md`
(D8–D16) for rationale.

## Authentication lifecycle
1. `POST /api/auth/login` — same-origin check → input validation → throttle check
   → lookup user → `status='active'` + scrypt verify. All failures return a single
   generic `Invalid credentials` (401), throttled returns 429 with the same body.
2. Success → throttle cleared → **fresh** session issued (any presented token
   destroyed first) → `auth.succeeded` audit event.
3. `POST /api/auth/logout` — revokes the current session, clears the cookie,
   `session.revoked` audit event.
4. Disable / password-change / recovery → all of the user's sessions are revoked.

Passwords: scrypt, salted, constant-time compare, format `scrypt:salt:hash`
(self-describing for a future Argon2id rehash-on-login). No composition rules;
long passphrases allowed; input bounded (≤4096) to prevent hashing DoS.

## Session management
| Property | Value |
|----------|-------|
| Token | 32 random bytes, hex; sha256 stored; never in URLs/logs |
| Cookie | HttpOnly, Secure (prod), SameSite=Lax, Path=/, host-only |
| Inactivity lifetime | 7 days (`expires_at`, slid forward on use, ≤1 write/hr) |
| Absolute lifetime | 30 days (`absolute_expires_at`, hard cap) |
| Rotation | New token on every successful login (fixation defense) |
| Revocation | logout, account disable, password change, recovery |

`SESSION_COOKIE_SECURE=true` is required in production (enforced by
`loadServerEnv`). The `__Host-` prefix is not used because it is incompatible
with the current cookie attributes we need; host-only + Secure + Path=/ give the
equivalent scoping.

## Roles & permission matrix
Roles are workspace-scoped. A single platform-admin concept is intentionally
**not** a workspace role (a workspace owner is not a platform superadmin).

| Permission | OWNER | ADMIN | EDITOR | REVIEWER | PUBLISHER | VIEWER |
|------------|:---:|:---:|:---:|:---:|:---:|:---:|
| workspace.read / *.read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| content.create / content.update | ✓ | ✓ | ✓ | | | |
| review.decide | ✓ | ✓ | | ✓ | | |
| publications.schedule / publications.cancel | ✓ | ✓ | | | ✓ | |
| channels.manage | ✓ | ✓ | | | | |
| members.manage | ✓ | ✓ | | | | |
| settings.manage | ✓ | | | | | |

Source of truth: `lib/shared/permissions.ts`. Enforcement: `requirePermission`
in `lib/server/authz.ts`, called by every workspace-scoped mutation. Only
permissions bound to implemented operations are enforced today.

## Workspace isolation (defense in depth)
1. **Application:** every query is scoped by `workspace_id`; `requirePermission`
   proves active membership first.
2. **Database:** composite UNIQUE `(workspace_id, id)` on `content`/`accounts`
   and composite FKs on `publication_targets` make a cross-workspace binding
   impossible even if (1) regressed.

**Row-Level Security is deliberately not used.** The app connects as one pooled
role and the worker runs with the same privileges; naive RLS would be bypassed
by that role and add a false sense of safety. Isolation is enforced by scoped
queries + composite constraints instead, which hold under pooling and the
worker. Revisit RLS only if per-tenant DB roles are introduced.

## Administrative bootstrap
`npm run db:setup` seeds the initial owner from `ADMIN_EMAIL` + `ADMIN_PASSWORD`
(≥16 chars, refuses `REPLACE_*` placeholders) and the three brand workspaces
(each with role `OWNER`). Idempotent. No default/hardcoded production password.

## Onboarding & recovery (admin CLI)
No self-registration, no email delivery in Phase 02.

```
npm run admin -- provision <email> <workspaceSlug> <ROLE>   # create/attach a member
npm run admin -- recover   <email>                          # reset password, revoke sessions
npm run admin -- disable   <email>                          # disable + revoke sessions
npm run admin -- enable    <email>
```

Generated credentials are printed to the operator's terminal **once** and are
never persisted or written to application logs. Role changes and member
add/remove for existing users are also available via `/api/members`
(members.manage). A tokenized, single-use, expiring invitation/recovery flow is
a documented extension point for when a verified email/UI channel exists.

## Request integrity (CSRF)
Every state-changing route calls `assertSameOrigin` (exact `Origin` match
against `APP_URL`; **missing Origin is rejected**), backed by SameSite=Lax
cookies and JSON bodies. No state-changing GET exists. The OAuth callback is the
one legitimate cross-origin GET redirect and is handled explicitly; full OAuth
`state`/PKCE hardening is Phase 05.

## Security headers (`next.config.ts`)
Enforced (not report-only): CSP (`default-src 'self'`, `frame-ancestors 'none'`,
`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`), `nosniff`,
`Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY`, and
`Strict-Transport-Security` in production.

**Staged CSP:** `script-src` currently allows `'unsafe-inline'` (the app has no
nonce pipeline yet) and `'unsafe-eval'` **only in development** (Next HMR).
Production never allows `unsafe-eval`. Tightening `script-src` to per-request
nonces via middleware is the named follow-up.

## Audit events
`audit()` (`lib/server/db.ts`) appends to the widened `events` table
(`actor_id`, `correlation_id`, `outcome`, nullable `workspace_id`). Captured:
`auth.succeeded`, `auth.failed`, `auth.throttled`, `session.revoked`,
`membership.added`, `membership.removed`, `role.changed` (plus Phase-01 domain
events). Never stores passwords, session tokens, provider tokens, or raw
recovery credentials. Retention/cleanup of security events is an operational
follow-up (no automatic pruning yet).

## Operational prerequisites
- `SESSION_COOKIE_SECURE=true`, HTTPS, and `APP_URL` set to the exact public
  origin in production.
- Set `TRUST_PROXY_HEADER=true` **only** behind a reverse proxy that overwrites
  `x-forwarded-for`; otherwise throttling buckets all traffic as `direct`.
- Keep `ENCRYPTION_KEY` (64 hex) server-only and backed up; rotating it is a
  Phase-05 concern (credential re-encryption).

## MFA — release blocker (NOT implemented)
MFA/passkeys are **not** implemented. The architecture leaves clear extension
points (per-user factor table, a post-password verification step, enforcement in
`requireUser`/login). A homegrown TOTP was deliberately not added to tick a box.

**Required before any unrestricted internet-facing deployment**, with
enrollment, authentication, recovery, and enforcement all verified. For the
current private, access-controlled release it is an accepted, documented risk.
