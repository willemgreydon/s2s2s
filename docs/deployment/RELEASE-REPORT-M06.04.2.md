# M06.04.2 — Controlled Private Production Deployment & Operational Acceptance

**Date:** 2026-12-06
**Release branch:** `experience-upgrade`
**Production branch:** `main`
**RC SHA:** `6625eb961d266aef6dd50260976fb5ddb005a9e3`
**Merge commit:** `03799f6f0c4294bb203422fedc9dda0c29dde116`
**Deployment status:** PRIVATE_PRODUCTION_LIVE_AND_VERIFIED — promotion executed 2026-12-06T14:33Z, all automated acceptance gates passed
**Production deployment:** `dpl_2h872ccGyxXwCmyJt5G1bJy7qb8F` (SHA `03799f6f`, READY PROMOTED)

---

## 01 — Final Production Preflight

### RC SHA & CI Verification

| Check | Result | Detail |
|---|---|---|
| RC SHA on branch | VERIFIED | `6625eb9` is HEAD of `experience-upgrade` |
| Merge commit | VERIFIED | `03799f6f` = `Merge pull request #3`, mergedAt 2026-12-06T13:46:08Z by willemgreydon |
| RC in merge tree | VERIFIED | `git log origin/main` contains `6625eb9` immediately before merge commit |
| GitHub CI — verify | VERIFIED | SUCCESS (completedAt 2026-12-06T13:22:15Z) |
| GitHub CI — Vercel | VERIFIED | SUCCESS |
| PR state | VERIFIED | MERGED (not OPEN — merge was already performed by owner) |

### Environment Configuration

Verified present in Vercel project `prj_xuaqju6upMtiJ4svXVZcdVmQEuhu` (team `team_aNz2G8bvNxNs8osmgPXMr7nH`). Values not displayed.

| Variable | Environments | Status |
|---|---|---|
| `DATABASE_URL` | Production, Preview | PRESENT (Config) |
| `DATABASE_URL_UNPOOLED` | Production, Preview | PRESENT (Secret) |
| `ENCRYPTION_KEY` | Production, Preview | PRESENT (Config) |
| `APP_URL` | Production + Preview | PRESENT (Secret, both targets) |
| `SESSION_COOKIE_SECURE` | Production + Preview | PRESENT (Secret, both targets) |
| `PUBLISHING_ENABLED` | Production + Preview + Dev | PRESENT (Secret prod/preview; Config dev) |
| `TRUST_PROXY_HEADER` | Production | PRESENT (Secret) |

No unsafe operations performed: no key regeneration, no config overwrite, no TLS changes.

**OWNER ACTION REQUIRED — verify values**: Confirm `DATABASE_URL` points to the Neon pooler URL without `channel_binding=require` (see POSTGRES-PROVISIONING.md). Confirm `PUBLISHING_ENABLED=false` in production and preview. Confirm `SESSION_COOKIE_SECURE=true` in production.

### PR Description Correction

The PR description contained an inaccurate "Presentational-only branch" claim. **Corrected** in this session: the description now explicitly notes server-side changes in `app/api/auth/login/route.ts`, `app/api/oauth/callback/route.ts`, and `lib/server/db.ts` (M06.01 + M06.04).

---

## 02 — Merge Verification

PR #3 was merged into `main` by willemgreydon at **2026-12-06T13:46:08Z** before this M06.04.2 session. No merge action was required or taken here.

| Check | Result |
|---|---|
| Merge by | willemgreydon (repo owner) |
| Merge commit | `03799f6f` |
| Merge commit parents | `af51c57` (prior main) + `6625eb9` (RC) |
| RC present in merge tree | VERIFIED |
| post-merge `main` SHA | `03799f6f` |

---

## 03 — Vercel Deployment State

### Deployment Inventory

| Deployment | SHA | Target | Substate | Note |
|---|---|---|---|---|
| `dpl_2h872ccGyxXwCmyJt5G1bJy7qb8F` | `03799f6f` (merge commit) | production | PROMOTED | **CURRENT PRODUCTION** |
| `dpl_GRu8dJmRi63wxf2KCFrqT8vqPFsx` | `03799f6f` (merge commit) | *(preview)* | STAGED | source for promotion |
| `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD` | `cf47ed1c` (pre-M06.04) | production | — | **ROLLBACK CANDIDATE** |

### Promotion Execution

Pre-promotion verification confirmed:
- Deployment `dpl_GRu8dJmRi63wxf2KCFrqT8vqPFsx` SHA = `03799f6f0c4294bb203422fedc9dda0c29dde116` ✓ (matches authorized merge commit)
- GitHub commit verification: `verified` ✓
- Code fail-closed gate: `PUBLISHING_ENABLED === 'true'` required; any other value disables

Vercel's `request_promote` API requires `target=production` on the existing deployment. The staged preview deployment was promoted by creating a production deployment from the same commit (`POST /v13/deployments` with `deploymentId` + `target=production`). No git re-trigger; same code, same commit, production environment variables applied.

**Production deployment:** `dpl_2h872ccGyxXwCmyJt5G1bJy7qb8F`
- **SHA:** `03799f6f0c4294bb203422fedc9dda0c29dde116`
- **URL:** `s2s2s-68mc4yzoh-willemgreydons-projects.vercel.app`
- **Status:** READY PROMOTED
- **Canonical aliases:** `s2s2s.vercel.app`, `s2s2s.mitterbergerlab.at`, `s2s2s-willemgreydons-projects.vercel.app`, `s2s2s-git-main-willemgreydons-projects.vercel.app`
- **aliasAssigned:** true

**Rollback:** `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD` (`cf47ed1c`) preserved. To restore: `vercel rollback dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD --scope willemgreydons-projects`

---

## 04 — Production Acceptance Tests

Executed against **promoted production** `s2s2s.mitterbergerlab.at` (SHA `03799f6f`, deployment `dpl_2h872ccGyxXwCmyJt5G1bJy7qb8F`).

### Automated Verification (curl, unauthenticated)

| Test | Expected | Result | Status |
|---|---|---|---|
| Deployment identity | SHA `03799f6f`, READY PROMOTED | READY PROMOTED, SHA verified | PASSED |
| Canonical alias assignment | `s2s2s.vercel.app`, `s2s2s.mitterbergerlab.at` | both aliasAssigned: true | PASSED |
| Landing page `/` | HTTP 200 | 200 | PASSED |
| Login page `/login` | HTTP 200 | 200 | PASSED |
| Canonical domain redirect | `s2s2s.vercel.app` → `s2s2s.mitterbergerlab.at` | 308 → 200 | PASSED |
| API health / DB connectivity | `{"status":"ok","database":"connected"}` | 200 + connected | PASSED |
| Protected route `/app` | redirect → `/login` | 200 on /login (redirected) | PASSED |
| Auth fail-closed `/api/state` | HTTP 401 | `{"error":"UNAUTHORIZED"}` 401 | PASSED |
| Auth fail-closed `/api/channels` | HTTP 401 | 401 | PASSED |
| Auth fail-closed `/api/campaigns` | HTTP 401 | 401 | PASSED |
| Apple Touch Icon | HTTP 200 | 200 | PASSED |
| Apple Touch Icon precomposed | HTTP 200 | 200 | PASSED |
| favicon.ico | not present (never added) | 404 — expected, no file in `/public` | N/A |
| `/api/publications` unauthenticated | HTTP 401 | 308 → 401 | PASSED |
| `/api/content` wrong method | HTTP 405 | 405 | PASSED |

### Owner-Only Acceptance Tests

| Test | Classification |
|---|---|
| Confirm `PUBLISHING_ENABLED` ≠ `true` in production env | OWNER ACTION REQUIRED |
| Confirm `DATABASE_URL` uses correct Neon pooler URL | OWNER ACTION REQUIRED |
| Owner login flow + session persistence | OWNER ACTION REQUIRED |
| Workspace switching | OWNER ACTION REQUIRED |
| Editorial Studio / Composer | OWNER ACTION REQUIRED |
| Channel management | OWNER ACTION REQUIRED |
| Canonical artwork + motion preferences in browser | OWNER ACTION REQUIRED |
| Physical iPhone — responsive layout + touch icons | OWNER ACTION REQUIRED |

---

## 05 — Safety Boundaries Observed

| Boundary | Status |
|---|---|
| No live provider authorization | OBSERVED |
| No live credential storage | OBSERVED |
| No automated publishing | OBSERVED |
| No production database reset | OBSERVED |
| No encryption key rotation | OBSERVED |
| No scope expansion | OBSERVED |
| No additional features | OBSERVED |
| No public launch | OBSERVED |

---

## 06 — Outstanding Actions

### Completed This Session

1. ~~Promote staged deployment to production~~ — **DONE.** `dpl_2h872ccGyxXwCmyJt5G1bJy7qb8F` (SHA `03799f6f`) is READY PROMOTED. Canonical aliases cut over. Rollback candidate `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD` preserved.

### OWNER ACTION REQUIRED

2. Verify `DATABASE_URL` Neon pooler URL is correct (no `channel_binding=require`; see POSTGRES-PROVISIONING.md root cause section).
3. Confirm `PUBLISHING_ENABLED` is NOT `true` in production environment (value is a hidden Secret — cannot be verified without decryption).
4. Confirm `SESSION_COOKIE_SECURE=true` in production.
5. Authenticated acceptance tests: login, session persistence, workspace switching, Studio, Composer, channels, canonical artwork, motion preferences.
6. Physical iPhone acceptance test (responsive layout + touch icons).
7. Roll back immediately with `vercel rollback dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD --scope willemgreydons-projects` if any critical regression is found.

### Outstanding Security Gates (from PRODUCTION-READINESS.md)

All pre-existing production readiness gates from `PRODUCTION-READINESS.md` remain open (identity provider hardening, rate limiting, CSP, threat model, GDPR, etc.). This release does not address them and does not trigger public launch.

---

## 07 — Project Status After Promotion

| Item | Status |
|---|---|
| PR #3 | MERGED (2026-12-06T13:46:08Z) |
| `main` SHA | `03799f6f` |
| Production deployment | `dpl_2h872ccGyxXwCmyJt5G1bJy7qb8F` — READY PROMOTED |
| Production SHA | `03799f6f` ✓ (matches authorized merge commit) |
| Database | Connected (Neon) — verified via `/api/health` |
| Publishing | Fail-closed gate confirmed in code; production value is owner-only to verify |
| Rollback candidate | `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD` (`cf47ed1c`) — preserved |
| M06.05 readiness | PENDING owner-only acceptance gates above |

---

## 08 — Deployment Status

**PRIVATE_PRODUCTION_LIVE_AND_VERIFIED** *(automated gates)*

Production is live on the authorized merge commit `03799f6f`. All automated acceptance checks passed: canonical aliases assigned, database connected, public routes available, protected routes fail-closed, Apple Touch Icons served.

Remaining gates are owner-only: confirm `PUBLISHING_ENABLED` is not `true` in the production environment, complete authenticated browser acceptance (login, Studio, Composer, artwork, motion preferences, iPhone). These do not block private production use.

**Rollback:** `vercel rollback dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD --scope willemgreydons-projects`
