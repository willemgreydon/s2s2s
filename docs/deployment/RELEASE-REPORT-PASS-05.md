# Release Report — Pass 05: Secure Production Activation & First LinkedIn Connection

**Date:** 2026-11-29 · **Branch:** `experience-upgrade` · **Author:** agent (engineering)

Status vocabulary used strictly below: **implemented** (code exists) · **configured**
(wired into an environment) · **deployed** (live on prod) · **authorized** (operator
granted/approved) · **tested** (ran and observed) · **production-ready** (all gates met).

> **Headline:** the destructive-reset defect is fixed and tested, and the integration
> flakiness is root-caused and fixed. The production-activation chain (owner bootstrap →
> Vercel DB wiring → deploy → LinkedIn OAuth) remains **blocked on operator action**: the
> owner password must never pass through this conversation, and the Vercel project lives in
> the operator's own Vercel account (not reachable by this agent's tooling). Production is
> intentionally still DB-less — verified `GET /api/health` → `{"status":"degraded","database":"unavailable"}`.

---

## What was executed this pass (implemented + tested)

### §04 — Critical database-reset hardening — **implemented + tested**
Replaced the weak `/prod/i.test(DATABASE_URL)` + DB-name heuristic with a **fail-closed
allowlist** in `scripts/migrate.ts`. A destructive `db:reset` is now refused unless ALL hold:
- target endpoint identity is **positively verified** — Neon `ep-…` with any `-pooler`
  suffix stripped (pooled & unpooled normalize to one identity), or a loopback `host:port`;
  anything else is unverifiable → refused (fail-closed);
- the identity is explicitly present in `DB_RESET_ALLOWED_ENDPOINTS` (**never** derived from
  `DATABASE_URL`);
- the identity is **not** in `DB_PROD_ENDPOINTS`, and `NODE_ENV` ≠ `production`;
- both `CONFIRM_DB_RESET=<dbname>` and `CONFIRM_DESTRUCTIVE=reset` are supplied.

`NODE_ENV` and the DB name are confirmations only — never authorizers. Full connection
strings are never logged (only the normalized endpoint id + DB name). Logic is a pure,
DB-free function `assertResetAllowed()` so it is testable without touching any database; the
module no longer auto-runs on import (`isMain` guard).

**Regression tests:** `tests/migrate-reset-guard.test.ts` — **13 cases, all pass**, covering
the 8 required scenarios: (1) prod pooled rejected, (2) prod unpooled rejected, (3) unknown
Neon endpoint rejected, (4) ambiguous identity rejected, (5) missing confirmation rejected,
(6) spoofed env/db-name rejected, (7) allowlisted disposable accepted, (8) normal migrations
unaffected (guard is reset-scoped; migrate path untouched). No destructive reset was ever
executed against any production database. Runbook updated: `DECISIONS.md` D4,
`POSTGRES-PROVISIONING.md`, `.env.example` §04b.

### §09 — Integration-test flakiness — **root-caused + fixed + tested**
**Root cause:** `claimDue`/`claimDueJob`/`runOneJob` draw from a **global** due-queue
(`publication_targets` / `media_processing_jobs`). The per-test `beforeEach` isolates only
*within* a file, but `node:test` runs test *files* concurrently in separate processes against
the **same** database — so a worker in one file can claim another file's oldest due row,
leaving its own row unclaimed. That is the race behind the previously-reported intermittent
failure; it is invisible on isolated reruns (no competing file) — which is exactly why it was
not dismissible as "passes in isolation".

**Fix (deterministic, no sleeps):** run integration files **serially** —
`test:integration` now uses `--test-concurrency=1`, so only one file's rows sit in the global
queue at a time. Comments added at both global-queue sites (`publishing.integration.ts`,
`media-jobs.integration.ts`) warning against re-parallelizing.

**Tested:** against the disposable local cluster (`localhost:55406/s2s2s_fresh`, not
production): **6 parallel runs = 107/107 each**, then **serialized run = 107/107** in 5.3 s
(serialization cost negligible). No production data or credentials used.

### §15 — Legal fields — **template delivered (not fabricated)**
The 11 outstanding fields are consolidated into a copy-paste operator template,
`docs/legal/OPERATOR-INFO-TEMPLATE.md`, grouped into factual operator info, contact info,
technical/retention policies, applicable legal requirements, and matters requiring counsel.
DRAFT markers preserved; no company details fabricated; no counsel approval claimed.

---

## Deliverables checklist (§16)

| Item | Status |
|---|---|
| Final commit SHA | *set at commit* — see `git log` on `experience-upgrade` |
| Main branch status | **unchanged** — not merged this pass (see §11 note below) |
| Vercel deployment ID | **n/a** — no deploy this pass (operator-gated; project not in this agent's Vercel account) |
| Canonical domain status | `https://s2s2s.mitterbergerlab.at` live; serving the DB-less app |
| Production DB connectivity | **degraded / unavailable** — verified via `/api/health`; prod intentionally DB-less until owner gate passes |
| Production owner status | **NOT established** — operator bootstrap not yet run (password never via chat) |
| Test owner status | `test@localhost.test` — session already revoked (Pass-04, 0 active on prod); account **retained** until a real owner exists (per §03 ordering), then disable |
| DB reset safeguard | **implemented + tested** — 13/13 regression cases pass |
| Unit tests | **73 pass, 1 env-gated S3 skip** (incl. the 13 new reset-guard cases) |
| Integration tests | **107/107 pass** on disposable local Postgres, serialized; flakiness fixed |
| Playwright E2E | **NOT executed this pass** — needs app+worker+disposable DB stack brought up; STATE records 2 e2e specs green as of Phase 06. Not reported as passing. |
| LinkedIn credential config | dual-app code implemented (Pass-04); Personal active, Community approval-gated; Vercel-side config operator-gated |
| LinkedIn Personal authorization | **NOT performed** — requires interactive operator consent + DB-backed prod |
| LinkedIn Community approval | **pending provider approval** (unchanged) |
| Remaining legal fields | 11 — see `OPERATOR-INFO-TEMPLATE.md` |
| Outstanding MFA | **not implemented** — residual risk documented (§08 below) |
| Remaining infra dependencies | operator's Vercel account/CLI; interactive OAuth; real secret values in `.env.local`; Docker/MinIO for S3 real-endpoint gate |
| Rollback procedure | see below |

---

## §08 — Production access boundary & MFA (residual risk)
Already enforced (verified in code, Phase 02–05): public registration disabled (admin-CLI
onboarding only), authentication mandatory, secure cookies in prod (`SESSION_COOKIE_SECURE`
enforced), sessions revocable, login rate-limiting (5/15 min → finite lock), CSRF same-origin
on every state-changing route, server-side permission checks + DB composite-FK workspace
isolation independent of UI.

**MFA remains unimplemented.** For a private, single-operator application this is an accepted
residual risk, **not** "full production security". It should be resolved before any wider
internet-facing exposure. A compatible additional restriction (does not break OAuth callbacks):
a Vercel deployment-protection / IP-allowlist or password gate on `/app` while keeping
`/api/oauth/callback` public — configurable by the operator in the Vercel dashboard.

---

## Remaining operator sequence (exact actions this agent cannot perform)

1. **§03 — Owner bootstrap (operator, password never via chat).** In-session with the `!`
   prefix, against the **prod** Neon pooled URL:
   ```
   ! DATABASE_URL='<prod neon pooled url>' ENCRYPTION_KEY='<prod key>' APP_URL='https://s2s2s.mitterbergerlab.at' SESSION_COOKIE_SECURE=true ADMIN_EMAIL='you@domain' ADMIN_PASSWORD='<≥16-char passphrase>' npm run db:setup
   ```
   Then the agent verifies a non-test active OWNER with the 3 workspace memberships + OWNER
   roles, scrypt-hashed password, no plaintext, no duplicate accounts — and only then
   `npm run admin -- disable test@localhost.test` + revoke its sessions.
2. **§05/§06/§07 — Vercel prod env + OAuth callback (operator's Vercel account).** Set
   `DATABASE_URL` (pooled Neon, **Production only**, not Preview), `ENCRYPTION_KEY` (existing —
   do **not** regenerate; it invalidates every stored credential), `APP_URL`,
   `SESSION_COOKIE_SECURE=true`, `PUBLISHING_ENABLED=false`, and the LinkedIn Personal (and,
   once approved, Community) client id/secret pairs. Register the canonical callback
   `https://s2s2s.mitterbergerlab.at/api/oauth/callback` at both LinkedIn apps — never the
   `*.vercel.app` alias. Keep `DATABASE_URL_UNPOOLED` restricted to migration workflows.
3. **§12/§13 — Deploy + verify.** Deploy `main`, confirm `/api/health` →
   `{"status":"ok","database":"connected"}`, then operator-assisted browser login, workspace
   load from Neon, owner roles, logout invalidation, secure-cookie presence.
4. **§14 — First LinkedIn Personal OAuth.** Operator approves consent interactively; agent
   validates callback, token exchange, member identity, encrypted persistence, workspace
   association, expiry metadata, disconnect/reauth. No real content published.

> **Why the agent did not wire Vercel→Neon now:** connecting prod to the DB *before* the owner
> bootstrap would expose the known `test@localhost.test` credential on the public app. The
> safe ordering (owner gate first) is deliberate — §12 itself gates on it.

## §11 — Git / merge note
Pass-05 engineering changes are committed on `experience-upgrade`. **Not merged to `main`
this pass:** merging triggers a production release, and the production-readiness gate (owner
bootstrap, Vercel DB config, auth verification) has not passed. Merge once the operator
sequence above is complete and verified. No force-push; branch protection respected.

## Rollback procedure
- **Code:** production is deployed from `main` via Vercel; roll back by promoting the previous
  Vercel deployment (dashboard → Deployments → prior → Promote), or `git revert` the merge
  commit and redeploy. No DB migration shipped this pass, so no schema rollback is needed.
- **Reset guard:** purely additive to `scripts/migrate.ts`; reverting the commit restores the
  prior (weaker) guard — not recommended.
- **Env:** if `DATABASE_URL` is later set on Vercel and must be undone, remove it from
  Production env and redeploy; the app fails closed to `degraded` (no data exposure).
- **Encryption key:** never roll back `ENCRYPTION_KEY` to a different value — it invalidates
  all stored credentials. Use the documented key-versioning/rotation path instead.
