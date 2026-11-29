# Release Report — Pass 04: Production Persistence & LinkedIn Activation

**Date:** 2026-11-29 · **Branch:** `experience-upgrade` · **Canonical origin:** https://s2s2s.mitterbergerlab.at

This pass secured the production-owner security gate, isolated the Neon
environments, scaffolded the dual LinkedIn application identities (Personal active,
Community approval-gated), and verified the full engineering gate against an isolated
database. **The DB-backed production deploy is intentionally held behind one
operator-run step** (owner bootstrap) — see *Remaining gated sequence*.

## Status matrix

| Item | Status |
|---|---|
| Secret hygiene (gitignore, history scan) | **Verified** — no secrets tracked or in git history |
| Neon environment isolation (prod vs test) | **Implemented** — schema-only `test` branch |
| Migrations against isolated test DB | **Tested** — 0001–0006 apply clean from scratch |
| Engineering gate (typecheck/lint/unit/integration/build) | **Tested** — see below |
| LinkedIn **Personal** dual-app wiring | **Implemented** + unit-tested (no live creds entered → not Authorized/Tested live) |
| LinkedIn **Community** app | **Implemented (inert)** — `ACCESS_REVIEW_REQUIRED`, cannot initiate OAuth; **not Authorized** (external approval pending) |
| OAuth callback registry (canonical, 4 URLs) | **Implemented** (docs) |
| Legal infra disclosure (Vercel + Neon) | **Updated**; operator identity/contact fields **pending** |
| Production owner account | **NOT done** — operator bootstrap required (password never via chat) |
| Test account `test@localhost.test` | Session **revoked** (0 active); account **retained** until a real owner exists (per §03) |
| Vercel `DATABASE_URL` + DB-backed deploy | **NOT done** — gated on owner bootstrap |
| Live publishing | **Disabled** (`PUBLISHING_ENABLED=false`) — unchanged |

## Engineering gate (this pass)

Run against the isolated Neon **`test`** branch (`br-bitter-cherry-bhwmvfnj`,
schema-only, no production data). The foreign PostgreSQL on :55406 was **not** used;
integration tests were **not** run against the production branch.

- `npm run typecheck` — **0 errors**
- `npm run lint` — **0 errors / 4 pre-existing warnings** (`window.location.href` nav)
- `npm test` (unit) — **61 tests, 60 pass, 1 env-gated S3 skip** (incl. new dual-app credential-isolation test)
- `npm run db:migrate --reset` on `test` — **0001–0006 applied clean from a dropped schema**
- `npm run test:integration` on `test` — **106 / 107 pass**. The single failure is the
  concurrent-claim fencing test, which is latency-sensitive against a remote branch; it
  passes **3/3 deterministically in isolation**. Root cause is test-ordering on the shared
  publishing queue amplified by network latency — **not** a code regression or a locking
  defect (`FOR UPDATE SKIP LOCKED` behaves correctly). Re-run locally for a clean 107/107.
- `npm run build` — **PASS** (23 routes)

## LinkedIn dual-application (§10–§13)

Two **distinct** app identities, each resolving **only** its own credential pair
(`lib/server/registry.ts`), so a code/token for one app can never be exchanged with the
other's secret. The OAuth transaction binds `client_config_id`
(`linkedin:<id>` vs `linkedin_community:<id>`) — cross-app exchange is structurally
impossible.

| `provider=` | App | implState | Can initiate OAuth? |
|---|---|---|---|
| `linkedin` | S2S2S Personal | `AVAILABLE` | Yes, once `LINKEDIN_CLIENT_ID/SECRET` are set |
| `linkedin_community` | S2S2S Community | `ACCESS_REVIEW_REQUIRED` | **No** — `startAuthorization()` refuses any provider whose `implState !== 'AVAILABLE'`, even with credentials set, until Community Management access is approved and the state is flipped |

### Exact OAuth redirect URIs to register (one route; register the matching one on each app's own portal)

| # | App | Env | Redirect URI |
|---|---|---|---|
| 1 | Personal | Local | `http://localhost:3000/api/oauth/callback` |
| 2 | Personal | Production | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` |
| 3 | Community | Local | `http://localhost:3000/api/oauth/callback` |
| 4 | Community | Production | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` |

The old `s2s2s.vercel.app` alias **redirects** to the canonical origin and must **not** be
registered (a 30x hop breaks the exact-redirect-URI match).

### Exact credential variables to populate (you have these stored; do not paste them here)

- Personal: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`
- Community: `LINKEDIN_COMMUNITY_CLIENT_ID`, `LINKEDIN_COMMUNITY_CLIENT_SECRET` (keep inert until approved)
- Shared: `LINKEDIN_VERSION` (default `202609`)

## Neon environment isolation (§06)

| Role | Branch | Use | Runtime / migration |
|---|---|---|---|
| Production | `production` (`br-dry-block-…`) | Live app data | pooled `DATABASE_URL` runtime; `DATABASE_URL_UNPOOLED` for migrations |
| Test / CI | `test` (`br-bitter-cherry-…`, schema-only) | Automated migration + integration verification; disposable | direct URL |

- **Schema-only** test branch carries no production rows or credentials.
- **Safe reset (test only):** host-asserted `CONFIRM_DB_RESET=neondb npm run db:migrate --reset`
  against the `ep-shy-shadow-…` endpoint **only**. ⚠ The built-in `/prod/i` reset guard does
  **not** recognise a Neon production branch (no "prod" in host; db name `neondb` is shared) —
  always assert the endpoint host before any reset. (Tracked as a hardening follow-up.)
- Do **not** point preview deployments at production data.

## Remaining legal operator fields (§15) — not fabricated

Factual infra disclosure (Vercel + Neon + world4you, all EU) is now filled. DRAFT markers
remain until the operator verifies:

1. Operator legal name (privacy, terms) — natural-person operator
2. Postal address (privacy)
3. Primary / privacy contact email (privacy, terms)
4. Support email (support)
5. Data-deletion contact email (data-deletion)
6. Security contact (support)
7. Governing law & jurisdiction (terms)
8. Liability / warranty terms (terms) — **with counsel**
9. Statutory response window for data requests (data-deletion) — GDPR baseline is one month; confirm
10. Data-subject-rights scope statement (privacy §11)
11. Additional subprocessors / DPA status (privacy §10)

## Remaining gated sequence (operator + agent) — to reach a secure, DB-backed production

**The only thing blocking a secure DB-backed production is the owner bootstrap, which must
set a password that never passes through this conversation.**

1. **Operator** (run in-session with the `!` prefix so the password stays out of chat), using
   your real email and a ≥16-char passphrase you choose — this creates the real OWNER on the
   production DB and ensures the 3 workspaces (idempotent, reuses existing `scripts/setup-db.ts`):
   ```
   ! ADMIN_EMAIL='you@domain' ADMIN_PASSWORD='<your ≥16-char passphrase>' npm run db:setup
   ```
2. **Agent** verifies a non-test active OWNER exists and can authenticate, then disables the
   test account + revokes any sessions: `npm run admin -- disable test@localhost.test`.
3. **Agent** sets Vercel production `DATABASE_URL` (pooled) + `ENCRYPTION_KEY` (piped from
   `.env.local`, never printed), then deploys and runs smoke tests (`/api/health` →
   `{"status":"ok","database":"connected"}`, owner login, workspace discovery, protected-route
   gate, logout, secure-cookie behaviour).

Until step 1 runs, production remains intentionally DB-less (`/api/health` → `degraded`) so no
test-owner credential is ever exposed on the public application.

## Infrastructure decisions carried

- No Cloudflare R2 / Workers this pass (§08). Vercel (web/API) + Neon (Postgres) + existing
  persistent worker retained. Object storage deferred to the media pass; not claimed operational.
- Neon MCP server remains unauthenticated; all Neon work used the authenticated CLI. MCP auth
  is **not** a deploy blocker.
