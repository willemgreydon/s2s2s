# Release Report — Pass 03 (Infrastructure, Canonical Domain & LinkedIn)

Date: 2026-11-29 · Branch: `experience-upgrade` → PR into `main` ·
Publishing: **DISABLED (fail-closed) throughout this pass**.

This pass verified live external state rather than trusting the Pass-02 report.
Several brief assumptions were **false** and are corrected below.

## 1. Canonical domain — ✅ LIVE

- `https://s2s2s.mitterbergerlab.at` returns **HTTP 200 with a valid TLS cert**
  (verified via public resolvers 8.8.8.8 / 1.1.1.1; a local resolver was caching
  a stale NXDOMAIN, which is why it can appear down from one machine).
- DNS (World4You): `s2s2s.mitterbergerlab.at  CNAME  cname.vercel-dns.com.` — correct.
- Vercel domain `verified: true`, `misconfigured: false`, `configuredBy: CNAME`.
- **`APP_URL` (Production) updated to `https://s2s2s.mitterbergerlab.at`.**
- `s2s2s.vercel.app` → canonical domain via a **308 redirect** (`next.config.ts`,
  host-matched to the exact alias only — no loop, preview URLs unaffected). This
  is required because the app has one trusted origin: OAuth callbacks and the CSRF
  origin check (`isAllowedOrigin`) are exact-matched to `APP_URL`.

Required World4You record (already present — keep it):
`Host s2s2s · Type CNAME · Value cname.vercel-dns.com · TTL default`

## 2. GitHub release — ✅ baseline established

- **Correction:** `main` did **not** exist; the repo default was
  `phase-06-media-infrastructure`. The deployed release lived on `experience-upgrade`.
- Created `main` at the Pass-02 baseline (`79f0ebc`) and pushed it.
- CI (`.github/workflows/ci.yml`) already existed and is comprehensive (npm ci →
  typecheck → lint → unit → Postgres-service migrate+integration → build → audit;
  least-privilege `contents: read`; `PUBLISHING_ENABLED=false`). It triggers on
  push/PR to `main`, so creating `main` activates it. **No new workflow needed.**
- Pass-03 changes land via PR `experience-upgrade → main`.
- Recommended (owner decision): set `main` as the GitHub **default** branch.

## 3. Vercel deployment — ✅ (Hobby plan, team `willemgreydons-projects`)

- Project `s2s2s` (`prj_xuaqju6upMtiJ4svXVZcdVmQEuhu`), region `iad1`.
- Note: the Claude↔Vercel MCP token cannot see this project (404); the Vercel
  **CLI** (`clausnisslmueller`) is authoritative and was used here.
- Production env: `APP_URL`, `SESSION_COOKIE_SECURE=true`, `PUBLISHING_ENABLED=false`.
- Still **no** `DATABASE_URL` / media storage in production (see §5–6).

## 4. Legal operator — exact fields required from the owner

Draft markers are **retained**; none invented, none removed. The pivotal question
is operator status: **private non-commercial project** vs **registered entity** —
it determines most fields. Consolidated checklist (grouped by real decision):

**A. Operator identity** (privacy §1, terms §intro)
1. Legal name — or “Claus Nisslmüller, private individual”.
2. Entity type + registration — or “none; private non-commercial project”.
3. Postal/registered address.
4. VAT number — or “not VAT-registered”.

**B. Contacts** (may all be one address)
5. Privacy contact email.
6. Support email.
7. Security contact email.
8. Data-deletion contact email.

**C. Legal terms**
9. Governing law & jurisdiction (likely Austria).
10. Liability/warranty stance (counsel; may stay DRAFT).
11. Statutory data-deletion response window (e.g. GDPR 30 days).

**Determined from implementation (owner to confirm, not invent):**
- Subprocessors: **Vercel** (hosting/edge), and once provisioned **Neon** (DB, EU)
  and **Cloudflare R2** (media, EU); social providers (**Meta**, **LinkedIn**) only
  when a workspace connects a channel. → fills `[SUBPROCESSOR LIST]`.
- Retention actually implemented: sessions expire (sliding + absolute cap); login
  attempts cleaned every 5 min; media GC is **off by default** (reference-safe
  tombstone→sweep). No analytics/tracking. → informs privacy §8.

## 5. PostgreSQL — see `docs/deployment/POSTGRES-PROVISIONING.md`

Neon (EU, free) is compatible with the `pg` client, pooling, transactions,
fenced-lease job locking, `pgcrypto`, and the serverless runtime — **no code
change**. Dev/test/prod are kept separate; tests never touch production; the
foreign instance on **port 55406 is never used**. **Not provisioned — awaiting approval.**

## 6. Object storage — see `docs/deployment/OBJECT-STORAGE-PROVISIONING.md`

Cloudflare R2 (EU, free, S3-compatible) works with **configuration only** — the
S3 adapter already reads `endpoint`/`region`/`forcePathStyle`. Private bucket,
least-privilege per-bucket token, signed bounded URLs. **Not provisioned — awaiting approval.**

## 7. Local worker — startup

The worker (`worker/index.ts`) is the durable background executor; **do not** rely
on Vercel serverless for background work. Verified properties: fail-closed on
`PUBLISHING_ENABLED`, fenced leases via `claimDue`, crashed-worker recovery via
`recoverStaleLeases`, one job per tick (bounded concurrency), SIGINT/SIGTERM
graceful stop (no new claims; in-flight uncertain ops left recoverable, never
auto-retried), periodic auth-attempt cleanup and reference-safe media GC.

Run locally (against the **authorized** dev/prod DB + storage, never port 55406):
```
cp .env.example .env.local   # fill DATABASE_URL, ENCRYPTION_KEY, storage, etc.
npm run db:setup             # migrate + seed first admin (idempotent)
npm run worker               # or: npm run worker:dev (watch)
```
Online/offline state: the worker logs online/offline with its `WORKER_ID` and
publishing state. **Scheduled jobs are durable while the worker is offline** —
they sit in the queue and are claimed on recovery. **Overdue-job policy: fail-closed**
— nothing publishes while offline, and no ambiguous external outcome is auto-retried;
overdue jobs wait for the worker (and for `PUBLISHING_ENABLED=true` + per-post opt-in).

## 8. LinkedIn Personal — config variables

```
LINKEDIN_CLIENT_ID=<Personal app client id>
LINKEDIN_CLIENT_SECRET=<Personal app client secret>
LINKEDIN_VERSION=202609
```
Scopes: `openid`, `profile`, `w_member_social` (`email` only if the UI needs it).

## 9. LinkedIn Community — config variables (RESERVED, not consumed)

```
# LINKEDIN_COMMUNITY_CLIENT_ID=<Community app client id>
# LINKEDIN_COMMUNITY_CLIENT_SECRET=<Community app client secret>
```
**Blocked externally** on Company-Page verification + Community Management API
approval. No code reads these yet; dual-app wiring is deferred until approval so
no unapproved scopes are ever requested. Keep commented until approved.

## 10. OAuth redirect URLs (one route for all providers)

| Environment | Redirect URI to register |
|---|---|
| Local | `http://localhost:3000/api/oauth/callback` |
| Production | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` |

Register **both** on the LinkedIn Personal app (and on Meta when used). The URI is
derived from `APP_URL` only — never a Host header.

## 11. Provider readiness (summary; full matrix `docs/integrations/PROVIDER-READINESS-MATRIX.md`)

| Provider | Adapter | State |
|---|---|---|
| LinkedIn Personal | ✅ | configuration-required (creds not yet entered), ready for controlled auth test |
| LinkedIn Community | ✅ (shared) | blocked — external approval |
| Facebook / Instagram | ✅ (Meta) | configuration-required |
| TikTok/Snap/Threads/YouTube/Pinterest/X | ✗ | modeled only; no adapter |

Configured app credentials ≠ an authorized account connection. Connection/token
states surface per channel in the Channels UI.

## 12. Test results (this pass, local)

| Gate | Result |
|---|---|
| Typecheck (`tsc --noEmit`) | ✅ 0 errors |
| Lint (`eslint .`) | ✅ 0 errors, 4 pre-existing warnings (`window.location.href`) |
| Unit (`npm test`) | ✅ 59 pass, 1 skipped (env-gated S3 round-trip), 0 fail |
| Production build (`npm run build`) | ✅ all routes compiled (redirect config valid) |
| Integration (`test:integration`) | ⏭ **blocked** — local Docker daemon unavailable (runs in CI against Postgres service) |
| E2E (`playwright`) | ⏭ **blocked** — needs running app + Docker |

Nothing fabricated. Integration/E2E are exercised by CI on the PR.

## 13. Remaining blockers

1. **Legal operator fields** (§4) — needs owner input; drafts retained meanwhile.
2. **Neon** provisioning — needs owner approval (free tier).
3. **R2** provisioning — needs owner approval (free tier).
4. **LinkedIn Community** — external LinkedIn approval.
5. **Local Docker** — unavailable, so integration/E2E only run in CI.
6. **MFA** — documented readiness gate (unchanged).
7. Provider credentials (LinkedIn/Meta) not yet entered by operator.

## 14. Production readiness assessment

Restricted public deployment is **healthy and canonical**: custom domain live over
HTTPS, canonical origin enforced, alias redirected, CI baseline on `main`,
publishing fail-closed. **Not yet a functional persistent platform** — gated on
production DB + storage provisioning (approval), provider credential entry, and
legal completion. No readiness gate was weakened; `PUBLISHING_ENABLED=false`
preserved end to end.
