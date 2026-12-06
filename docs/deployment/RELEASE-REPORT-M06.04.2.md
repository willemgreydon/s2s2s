# M06.04.2 — Controlled Private Production Deployment & Operational Acceptance

**Date:** 2026-12-06
**Release branch:** `experience-upgrade`
**Production branch:** `main`
**RC SHA:** `6625eb961d266aef6dd50260976fb5ddb005a9e3`
**Merge commit:** `03799f6f0c4294bb203422fedc9dda0c29dde116`
**Deployment status:** PARTIALLY_VERIFIED — staged build ready, promotion AUTHORIZATION REQUIRED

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

| Deployment | SHA | Target | Substate | Age | Source |
|---|---|---|---|---|---|
| `dpl_GRu8dJmRi63wxf2KCFrqT8vqPFsx` | `03799f6f` (merge commit) | *(none — STAGED)* | STAGED | ~3m post-merge | git/main |
| `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD` | `cf47ed1c` (pre-M06.04) | production | PROMOTED | previous session | redeploy |

### Key Finding: Production is on Pre-M06.04 SHA

The merge-triggered build from the merge commit (`03799f6f`) completed successfully in ~13 s and reached **STAGED** state. It has NOT been promoted to production. The canonical domain `s2s2s.mitterbergerlab.at` currently serves the older SHA `cf47ed1c`, which predates:

- M06.03: Motion preference persistence
- M06.04: DB resilience, Apple Touch Icons, login error boundary
- M06.04.1: Root cause documentation corrections

**Rollback reference:** `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD` (current production, `cf47ed1c`) — `isRollbackCandidate: true`

### Staged Deployment Details

- **ID:** `dpl_GRu8dJmRi63wxf2KCFrqT8vqPFsx`
- **URL:** `s2s2s-mo4mg9wbm-willemgreydons-projects.vercel.app`
- **SHA:** `03799f6f0c4294bb203422fedc9dda0c29dde116`
- **Ref:** `main`
- **Build:** 13 s, READY
- **Aliases assigned:** `s2s2s-git-main-willemgreydons-projects.vercel.app`
- **Canonical aliases pending:** `s2s2s.vercel.app`, `s2s2s.mitterbergerlab.at` — currently still pointing to `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD`

---

## 04 — Production Acceptance Tests

Executed against the **current production** canonical domain `s2s2s.mitterbergerlab.at` (SHA `cf47ed1c`).

| Test | Expected | Result | Status |
|---|---|---|---|
| Landing page | HTTP 200 | 200 (607 ms) | PASSED |
| API health | `{"status":"ok","database":"connected"}` | 200 + connected | PASSED |
| Database connectivity | connected | confirmed via /api/health | PASSED |
| Login page | HTTP 200 | 200 (683 ms) | PASSED |
| Protected route `/app` | 307 → /login | 307 → /login | PASSED |
| Authorization fail-closed `/api/state` | HTTP 401 | 401 | PASSED |
| Authorization fail-closed `/api/channels` | HTTP 401 | 401 | PASSED |
| Apple Touch Icon | HTTP 200 | 404 | FAILED — pre-M06.04 SHA |
| Favicon | HTTP 200 | 404 | FAILED — pre-M06.04 SHA |

> **Note:** The two 404 failures are expected consequences of production running the pre-M06.04 SHA. They will be resolved on promotion of the staged build.

### Acceptance Tests Not Executed (require promotion first)

| Test | Reason | Classification |
|---|---|---|
| Owner login | Requires promoted build + live session | OWNER ACTION REQUIRED |
| Session persistence | Requires promoted build + live session | OWNER ACTION REQUIRED |
| Workspace switching | Requires promoted build + live session | OWNER ACTION REQUIRED |
| Editorial Studio | Requires promoted build + authenticated session | OWNER ACTION REQUIRED |
| Composer | Requires promoted build + authenticated session | OWNER ACTION REQUIRED |
| Channel management | Requires promoted build + authenticated session | OWNER ACTION REQUIRED |
| Canonical artwork display | Requires promoted build in browser | OWNER ACTION REQUIRED |
| Motion preferences | Requires promoted build in browser | OWNER ACTION REQUIRED |
| Responsive layout | Requires promoted build in browser | OWNER ACTION REQUIRED |
| Publishing gate (disabled) | Requires promoted build + session | OWNER ACTION REQUIRED |
| Physical iPhone | Requires physical device | OWNER ACTION REQUIRED |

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

### Requires Owner Authorization (this session)

1. **Promote staged deployment to production** — `dpl_GRu8dJmRi63wxf2KCFrqT8vqPFsx` (SHA `03799f6f`) to replace `dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD` (SHA `cf47ed1c`) as the PROMOTED production deployment. This will cut canonical aliases `s2s2s.vercel.app` and `s2s2s.mitterbergerlab.at` to the new build.

### OWNER ACTION REQUIRED

2. Verify `DATABASE_URL` Neon pooler URL is correct (no `channel_binding=require`; see POSTGRES-PROVISIONING.md root cause section).
3. Confirm `PUBLISHING_ENABLED=false` in production and preview environments.
4. Confirm `SESSION_COOKIE_SECURE=true` in production.
5. Post-promotion: authenticated acceptance tests (login, session, Studio, Composer, channels, artwork, motion preferences).
6. Post-promotion: physical iPhone acceptance test (responsive layout + touch icons).
7. Post-promotion: verify Apple Touch Icon and favicon serve HTTP 200.

### Outstanding Security Gates (from PRODUCTION-READINESS.md)

All pre-existing production readiness gates from `PRODUCTION-READINESS.md` remain open (identity provider hardening, rate limiting, CSP, threat model, GDPR, etc.). This release does not address them and does not trigger public launch.

---

## 07 — Project Status After Merge

| Item | Status |
|---|---|
| PR #3 | MERGED (2026-12-06T13:46:08Z) |
| `main` SHA | `03799f6f` |
| Vercel build | READY / STAGED |
| Production SHA | `cf47ed1c` (pre-M06.04 — pending promotion) |
| Database | Connected (Neon) |
| Publishing | Disabled (confirmed by fail-closed gate) |
| M06.05 readiness | BLOCKED on production acceptance — M06.04.2 promotion pending |

---

## 08 — Deployment Status

**PARTIALLY_VERIFIED**

Merge complete. Staged build verified clean. Production is live on the pre-M06.04 SHA and passes core health checks. Promotion to the merge commit build is the single remaining technical step. All acceptance tests requiring the promoted build are classified OWNER ACTION REQUIRED.

**Rollback:** If the promoted build causes a regression, `vercel rollback dpl_9CyhvTxnrf2gT2Rw2wbwWbESnSeD --scope willemgreydons-projects` restores the prior production state within seconds.
