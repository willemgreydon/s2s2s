# s2s2s — Authentication & Authorization Threat Model

Phase 02. Scope: the private internal release. Focus is identity, session, and
multi-workspace authorization. Provider OAuth hardening is Phase 05.

Ranked by impact × exploitability. **Status** is the Phase-02 disposition.

| # | Threat | Vector | Impact | Status |
|---|--------|--------|--------|--------|
| T1 | **Cross-workspace resource binding** | Schedule a publication in WS A that references WS B's social account/content by guessing ids | Publication through the wrong brand; credential misuse | **Fixed** — app routes are workspace-scoped *and* DB composite FKs (`pubtarget_account_ws_fk`, `pubtarget_content_ws_fk`) reject it. Tested (`isolation.integration.ts`). |
| T2 | **Broken object/function-level authz** | Authenticated member of WS A calls a mutation against WS B, or a VIEWER performs an EDITOR/OWNER action | Horizontal + vertical privilege escalation | **Fixed** — every mutation calls `requirePermission(user, workspace, perm)`; membership + role checked server-side. Tested. |
| T3 | **Missing session revocation** | Disabled user keeps a valid session; password change doesn't invalidate old sessions | Persistent access after offboarding/compromise | **Fixed** — `sessionUser` rejects disabled users and sessions predating `password_changed_at`; logout + `revokeUserSessions` + admin disable/recover revoke. Tested. |
| T4 | **Brute-force / credential stuffing** | Repeated `/api/auth/login` attempts | Account compromise | **Fixed** — DB-backed account+source throttle, 5/15min → finite 15-min lock. Tested. |
| T5 | **Session fixation** | Attacker plants a session cookie before login | Session hijack | **Fixed** — login destroys any presented token and issues a fresh one; no pre-auth session exists. |
| T6 | **CSRF on state-changing routes** | Cross-site POST/DELETE from a logged-in browser | Unauthorized mutation | **Mitigated** — enforced same-origin check (missing Origin rejected) + SameSite=Lax + JSON Content-Type + no state-changing GET. Defense in depth; tested (origin predicate). |
| T7 | **Loss of the final workspace owner** | Demote/remove the last OWNER | Ungovernable workspace | **Fixed** — transactional last-owner guard in `setMemberRole`/`removeMember`. Tested. |
| T8 | **Weak password storage** | DB disclosure | Offline cracking | **Mitigated** — scrypt (salted, constant-time compare). Argon2id is a documented upgrade path (DECISIONS D13). |
| T9 | **Account enumeration / timing** | Distinguish real vs fake emails via error text/latency | Recon | **Mitigated** — single generic "Invalid credentials" for all failure modes incl. throttled + disabled. Password hash runs on valid accounts; residual micro-timing accepted for internal release. |
| T10 | **Clickjacking / mixed content** | Frame the app, inject scripts | UI redress, XSS escalation | **Mitigated** — CSP `frame-ancestors 'none'` + `X-Frame-Options: DENY`; enforced CSP limits script/object sources (staged `script-src`, D14). |
| T11 | **Session theft via transport/log** | Token in URL, logs, or non-HttpOnly cookie | Hijack | **Fixed** — tokens only in HttpOnly/Secure(prod)/SameSite cookies, sha256 at rest, never logged or in URLs. |
| T12 | **Open redirect** | Manipulate post-login/OAuth redirect target | Phishing | **Not present** — redirects are server-constructed from `APP_URL`; no user-controlled redirect param is followed. |
| T13 | **Unsafe admin bootstrap** | Default/hardcoded owner credentials | Trivial takeover | **Fixed** — seed requires `ADMIN_EMAIL` + ≥16-char `ADMIN_PASSWORD`, refuses `REPLACE_*`; admin CLI generates high-entropy secrets shown once. |
| T14 | **Audit gaps** | No record of security events | Undetected abuse | **Mitigated** — structured `audit()` events for auth, session, membership and role changes; no secrets stored. |
| T15 | **No MFA** | Phished/leaked password | Account compromise on an internet-facing deployment | **Open (documented blocker)** — extension points defined; required before unrestricted public hosting. See `SECURITY.md`. |

## Trust boundaries
- **Browser ↔ server:** every mutation re-authenticates (session) and re-authorizes (`requirePermission`). Client-side permission gating in the UI is UX only.
- **Server ↔ Postgres:** workspace scoping in queries + composite FK/constraint enforcement. A single pooled app role (no RLS — see SECURITY.md for why).
- **Server ↔ providers:** out of scope here (Phase 05); publishing remains fail-closed.
- **Reverse proxy:** forwarded client IP trusted only when `TRUST_PROXY_HEADER=true`.
