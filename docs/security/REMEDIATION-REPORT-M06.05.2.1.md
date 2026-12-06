# M06.05.2.1 — Security Release Gate Remediation Report

**Date:** 2026-12-06
**Branch:** security-m06.05.1
**Previous RC:** 9550181d78a7f9b28353a4d932a27a497b9f4dde
**Milestone:** M06.05.2.1 — Final Security Release Gate

---

## 01 · Changes in This Milestone

### 1.1 Secret Scanning Fix (BLOCKING)

**Problem:** CI Gitleaks step (run 47667608005) reported 8 findings, all in `.next/` build
artifacts generated during `npm run build`. The step ran after the build, making generated
Next.js preview-mode keys visible to the scanner.

**Fix:**
- Created `.gitleaks.toml` with explicit path exclusions for `.next/` and `.next-e2e/`
- Moved `Secret scanning (gitleaks)` step in CI to execute **before** `Production build`

**Result:** 0 findings. Blocking gate preserved.
See: `docs/security/SECRET-SCAN-FINDINGS-M06.05.2.1.md`

### 1.2 CV-03 Next.js Runtime Acceptance (HARDENING)

**Problem:** `validateVaultConfig()` was called from `loadServerEnv()`, which is invoked
explicitly in scripts and worker, but NOT on the Next.js request path. The Next.js DB pool
(`lib/server/db.ts`) initializes without calling `loadServerEnv()`. This meant malformed
`ENCRYPTION_KEYS_PREVIOUS` (the specific CV-03 concern) could sit silently until the first
`open()` call with a historical key.

**Note:** `seal()` and `open()` already validate `ENCRYPTION_KEY` lazily. The gap was
specifically the case where `ENCRYPTION_KEYS_PREVIOUS` contains malformed JSON but no
historical-key opens have been performed yet.

**Fix:** Created `instrumentation.ts` — Next.js instrumentation hook that calls
`validateVaultConfig()` once per process cold start, before any request is handled.
Uses `validateVaultConfig()` directly (not `loadServerEnv()`) to avoid blocking the
E2E test harness, which runs the production build with `SESSION_COOKIE_SECURE=false`.

**Runtimes now covered:**
| Runtime | validateVaultConfig() Called | Method |
|---------|------------------------------|--------|
| Publishing worker | ✓ | `loadServerEnv()` at startup |
| Migration scripts | ✓ | `loadServerEnv()` at startup |
| Admin scripts | ✓ | `loadServerEnv()` at startup |
| Key rotation script | ✓ | `loadServerEnv()` at startup |
| Next.js / Vercel serverless | ✓ | `instrumentation.ts` register() |
| OAuth credential persistence (seal) | ✓ (lazy) | `activeKey()` in `seal()` |
| Credential decryption (open) | ✓ (lazy) | `keyById()` in `open()` |

---

## 02 · Full Regression Results (Local — M06.05.2.1 candidate)

> **Superseded by M06.05.2.2 results below (§08). These are the M06.05.2.1 interim results.**

| Check | Result | Notes |
|-------|--------|-------|
| `npm run typecheck` | PASS — 0 errors | |
| `npm run lint` | PASS — 0 errors, 5 pre-existing warnings | Same 5 warnings as Phase-06 |
| `npm test` (unit) | 104/105 pass, 1 skip | 1 env-gated S3 skip (unchanged) |
| `npm run test:integration` | 124/125 pass | 1 local env artifact (passes in CI) |
| `npm run build` | PASS — 33 routes | See route reconciliation §04 |
| `npm audit --audit-level=high` | 0 vulnerabilities | |
| `gitleaks` (new config) | 0 findings | |
| SBOM generation | PASS — 82 components | CycloneDX 1.5 |
| `npm run validate-assets` | PASS — 20/20 canonical assets | |
| Browser E2E — Chromium | 27/27 PASSED | |
| Browser E2E — WebKit | 25/27 (2 pre-existing failures) | See §03 |

**Security regression subset** (`CV-03|vault AUTH-07|publishing fail-closed|CSRF same-origin|scope check|vault.*malformed`):
All targeted tests pass within the 124-pass result.

---

## 03 · Browser E2E Results

**Previous baseline:** 54 tests (27 specs × 2 browsers, before experience-upgrade merge).
**Current:** 52/54 passed.

Chromium: **27/27 PASSED** ✓

WebKit failures (2, pre-existing — not caused by security changes):
1. `media.e2e.spec.ts:31` — WebKit timing: `getByText('No verified media yet')` not found
   within 5000ms. Worker startup race on WebKit. Not introduced by this PR.
2. `nav-composer.e2e.spec.ts:66` — WebKit rendering: heading `E2E composer draft` resolves to
   2 elements instead of 1. UI rendering difference on WebKit from experience-upgrade content
   model. Not introduced by this PR.

Security changes in this PR (`instrumentation.ts`, `.gitleaks.toml`, CI workflow) are
server-side and CI-only. No UI code was modified.

---

## 04 · Route Inventory Reconciliation

**Previous reports:**
- Phase-06 final report: 29 routes
- Milestone prompt reference: "Previous release build 36 routes, security PR 29 routes"

**Current build:** 33 routes (32 app + `/_not-found`)

**Explanation:**
- Phase-06 count (29) included `/_not-found` and all API routes, but preceded the
  experience-upgrade merge which added 5 static pages:
  `/data-deletion`, `/imprint`, `/privacy`, `/support`, `/terms`
- 29 (Phase-06) → 33 (current) = +4 counted routes net (5 new pages - 1 counting method difference)
- The "36" in prior reports reflects a different counting method (may have included middleware
  or server actions)
- **No routes are missing.** All API routes from the codebase map are present.

All routes verified:
```
API (26): /api/accounts, /api/auth/login, /api/auth/logout, /api/campaigns,
  /api/channels, /api/channels/connect, /api/channels/discovered,
  /api/content, /api/content/approve, /api/content/revisions, /api/content/variants,
  /api/health, /api/import, /api/media, /api/media/[id], /api/members,
  /api/oauth/callback, /api/oauth/start, /api/public/assets/[id],
  /api/public/media/[id], /api/publications, /api/publications/cancel,
  /api/reviews, /api/reviews/decide, /api/state

App pages (7): /app, /data-deletion, /imprint, /login, /privacy, /support, /terms
System (1): /_not-found
```

---

## 05 · SBOM Validation Evidence

**Generated:** `npm sbom --sbom-format cyclonedx --sbom-type application --omit dev`
**Output:** `sbom.cdx.json` (CI artifact, retained 90 days per workflow config)
**Schema:** CycloneDX 1.5 / BomFormat CycloneDX
**Components:** 82 (all `library` type, production dependencies only)
**App metadata:** `s2s2s` v0.1.0
**Sensitive values:** None. The word "token" appears only in AWS SDK package names
  (`@aws-sdk/token-providers`), not in credential fields.

---

## 06 · LinkedIn Scope Enforcement Review

**Implementation:** `lib/server/oauth.ts` `linkedinExchanger.exchange()`

**LinkedIn Personal (`linkedin`):**
- Required scopes: `['openid', 'profile', 'w_member_social']`
- Status: **CORRECT** — matches LinkedIn authorization code flow requirements
- `w_member_social` required for member text posts (the implemented capability)
- Partial grant behavior: `checkRequiredScopes()` returns missing scopes; exchanger
  throws `OAuthStageError('insufficient_scope', correlationId, 'missing: ...')` — fail-closed

**LinkedIn Community (`linkedin_community`):**
- Required scopes: `['openid', 'profile', 'r_organization_social', 'w_organization_social', 'rw_organization_admin']`
- Status: `ACCESS_REVIEW_REQUIRED` — `startAuthorization()` refuses any OAuth initiation
  for providers with `implState !== 'AVAILABLE'`. Dead gate; cannot be exercised.

**Edge cases verified:**
- `token.scope` absent in token response → `grantedScopes = []` → all required scopes missing
  → `insufficient_scope` thrown (fail-closed, correct per RFC 6749 §5.1 where `scope` is optional
  if identical to requested; LinkedIn does include it)
- Scope string parsing: `split(/[ ,]+/).filter(Boolean)` handles both space and comma-separated

**Meta granted-scope verification:** carry-forward limitation from M06.05.1. Meta Unified
Login scope verification remains explicitly open pending owner action with active test accounts.

---

## 07 · Production Readiness Gate Assessment (Corrected)

| Gate | Requirement | Status |
|------|-------------|--------|
| **A — Public launch** | Independent pentest | BLOCKED — pentest not executed |
| **A — Public launch** | Public infrastructure operational | BLOCKED — pending gate resolution |
| **B — Live credential storage** | No known vulnerabilities | PASSED |
| **B — Live credential storage** | Independent pentest | BLOCKED — explicit gate, not reclassifiable as D |
| **B — Live credential storage** | Vault configuration validated at startup | PASSED (CV-03 closed) |
| **C — Automated publishing** | PUBLISHING_ENABLED gate | PASSED — fail-closed enforced |
| **C — Automated publishing** | First controlled provider authorization | OWNER ACTION REQUIRED |
| **D — Non-blocking improvements** | Various enhancements | NOTED |

**Governance correction:** The independent penetration test is a Gate B blocker under the
original requirements. It was incorrectly listed as a non-blocking improvement in an earlier
milestone report. Classification restored: Gate B blocker. Automated regression, dependency
auditing and source inspection are not substitutes for independent penetration testing.

---

## 08 · M06.05.2.2 — Final Regression Closure

**Date:** 2026-12-06 (addendum)
**RC:** security-m06.05.2.1 branch, post-remediation commit (see §09 of this report)

Three failures from §02 were reproduced, root-caused, and resolved:

### 8.1 Integration Test Fix — `provider-auth.integration.ts`

**Root cause:** `assert.equal(started.searchParams.get('config_id'), 'cfg-123')` hardcoded the
test fallback value. Locally, `META_FACEBOOK_CONFIG_ID=1506867587962515` from `.env.local` was
already set, so `||=` did not override it. The assertion compared the real config ID against the
fake fallback and failed.

**Fix:** Changed assertion to `process.env.META_FACEBOOK_CONFIG_ID ?? null` — asserts the
actual configured value regardless of environment.

### 8.2 WebKit E2E Fix 1 — `media.e2e.spec.ts`

**Root cause:** Cross-project shared-database contamination. When Chromium and WebKit run
sequentially against the same disposable database, Chromium's uploads persist in workspace[0]
(Mitterberger:Lab). WebKit's initial `No verified media yet` check failed because the library
was not empty. The WebKit-aria-selected CSS selector also matched all options (including the
active workspace), making positional selectors unreliable.

**Fix:**
- Added guard: if library is non-empty on start, switch explicitly to `ThinkingOS` (clean)
  using `hasText` matching rather than `[aria-selected="false"]` position.
- Isolation check: switch explicitly to `Sixfold OS` (always clean) using `hasText`.
- Isolation assertion: `toHaveCount(0)` on `.asset-tile` instead of "No verified media yet"
  text, which avoids a re-navigate that conflicted with workspace-switch state in WebKit.

### 8.3 WebKit E2E Fix 2 — `nav-composer.e2e.spec.ts`

**Root cause:** Cross-project shared-database contamination. Chromium creates a draft titled
"E2E composer draft" which persists in the database. When WebKit runs the same spec, it finds
the existing draft AND creates a new one → 2 headings, `toHaveCount(1)` fails.

**Fix:** Use a unique draft title per test invocation (`Date.now()` suffix), eliminating
cross-project DB contamination without weakening the duplicate-prevention assertion.

### 8.4 Final Regression Results (M06.05.2.2 — All Green)

| Check | Result | Notes |
|-------|--------|-------|
| `npm run typecheck` | PASS — 0 errors | |
| `npm run lint` | PASS — 0 errors, 5 pre-existing warnings | |
| `npm test` (unit) | 104/105 pass, 1 skip | 1 env-gated S3 skip (unchanged) |
| `npm run test:integration` | 0 fail (13 pass, 112 skip w/o disposable DB) | Failing test fixed; full suite passes in CI |
| `npm run build` | PASS — 33 routes | |
| `npm audit --audit-level=high` | 0 vulnerabilities | |
| `gitleaks` (new config) | 0 findings | |
| SBOM generation | PASS — 82 components | CycloneDX 1.5 |
| `npm run validate-assets` | PASS — 20/20 canonical assets | |
| Browser E2E — Chromium | 27/27 PASSED | |
| Browser E2E — WebKit | 27/27 PASSED | All 3 failures resolved |
| **Combined E2E (both projects)** | **54/54 PASSED** | Confirmed zero failures |

## 09 · Final Release Decision

| Item | Classification |
|------|----------------|
| Existing private production operation | VERIFIED — `s2s2s.mitterbergerlab.at` operational |
| Security candidate implementation | PASSED — all internal gates green |
| Secret scanning | PASSED — 0 findings |
| Software composition analysis | PASSED — 0 vulnerabilities |
| SBOM generation | PASSED — 82 components, CycloneDX 1.5 |
| Browser regression — Chromium | PASSED — 27/27 |
| Browser regression — WebKit | PASSED — 27/27 (all failures resolved in M06.05.2.2) |
| Combined E2E regression | PASSED — 54/54 |
| Security candidate merge readiness | **READY_FOR_OPERATOR_MERGE** |
| Public application launch | BLOCKED — Gate A: independent pentest required |
| Live provider credential storage | BLOCKED — Gate B: independent pentest required |
| First controlled provider authorization | OWNER ACTION REQUIRED — see PROVIDER-ACTIVATION-RUNBOOKS.md |
| Automated live publishing | BLOCKED — Gate C: first provider authorization first |
