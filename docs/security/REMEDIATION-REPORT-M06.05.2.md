# s2s2s — Remediation Report M06.05.2

**Date:** 2026-12-06  
**Branch:** `security-m06.05.1`  
**Commit:** pending push (follows M06.05.1 at `69ea1fe`)  
**Author:** Security acceptance pass — M06.05.2

---

## Remediations Applied This Release

### REM-03 — CV-03: `ENCRYPTION_KEYS_PREVIOUS` validated at process startup

**Finding (from M06.05.1):** `ENCRYPTION_KEYS_PREVIOUS` was only parsed on first `keyById()` call. Malformed JSON or structurally invalid configuration would not be detected until a rotated credential was opened at runtime.

**Action:**
- Added `validateVaultConfig()` to `lib/server/vault.ts` (exported).
- Called from `loadServerEnv()` in `lib/server/env.ts` immediately after the core schema validation.
- Validates: JSON parsability, object type (not array/primitive), non-empty key identifiers, 64-hex key format, duplicate key identifiers, active-kid collision.
- Never exposes key material in diagnostics — error messages name the env var and the structural violation only.
- Fail-closed: startup aborts on any misconfiguration.

**Files changed:** `lib/server/vault.ts`, `lib/server/env.ts`

**Tests added:** 6 pure tests in `tests/security-regression.integration.ts`:
- absent `ENCRYPTION_KEYS_PREVIOUS` is valid
- valid previous keys accepted
- malformed JSON rejects
- array JSON rejects
- bad hex key (too short) rejects
- active kid collision rejects

---

### REM-04 — LinkedIn granted scope enforcement at connect time

**Finding:** OAuth scope verification stored whatever LinkedIn returned (`scope_verified = grantedScopes.length > 0`) without checking that the required scopes were actually granted. A user who declined `w_member_social` during authorization would be connected with partial access.

**Action:**
- Added `checkRequiredScopes(requiredScopes, grantedScopes): string[]` helper to `lib/server/oauth.ts` (exported for independent testing).
- LinkedIn exchanger (`linkedinExchanger`) now calls `checkRequiredScopes(cfg.def.scopes, grantedScopes)` after token exchange. If any required scope is missing, `OAuthStageError('insufficient_scope')` is thrown — the connection is rejected.
- Added `'insufficient_scope'` to the `OAUTH_STAGES` union type (now 15 stages).
- Meta Unified Login remains carry-forward (Phase 07) — BISU tokens do not return a scope list in the exchange response.

**Files changed:** `lib/server/oauth.ts`

**Tests added:** 3 pure tests in `tests/security-regression.integration.ts`:
- full required set present returns no missing
- missing required scope is detected
- empty granted set returns all required as missing

---

### REM-05 — Security automation: SBOM generation + secret scanning in CI

**Finding (R05, R06 from Risk Register):** No automated secret scanning ran in CI; no formal SBOM was generated per release.

**Action:**
- Added gitleaks v8.21.2 to CI: `--no-git --redact` mode; runs on the full source tree; gate is blocking.
- Added `npm sbom --sbom-format cyclonedx --sbom-type application --omit dev` to CI; uploads as `sbom-<sha>` artifact with 90-day retention (CycloneDX 1.5, 82 production components).
- Added security regression test pattern filter to CI (`npm run test:integration -- --test-name-pattern ...`).

**Files changed:** `.github/workflows/ci.yml`

---

### REM-06 — Security regression test bugs fixed (never executed against real DB)

**Finding:** M06.05.1 added 6 security integration tests that were never run against a real DB. When first executed, three bugs were found:

| Test | Bug | Root cause |
|------|-----|-----------|
| "revoked session is rejected" | `sessionUser()` returned null before revocation | `SESSION_TOK` was `'sec-test-session-...'` (49-char prefixed string); `sessionUser` requires a 64-char hex token (`/^[a-f0-9]{64}$/`) |
| "OAuth replay: consumed transaction cannot be reused" | `consumeTransaction` returned null on first consume | `startAuthorization` used `SESSION_TOK + '-oauth'` (not in DB) but `consumeTransaction` checks `session_hash` binding; mismatched tokens |
| CV-03 "array JSON rejects" | Test assertion failed | `'["bb".repeat(32)]'` is not valid JSON (JS expression) — `JSON.parse` threw before reaching the type check |

**Action:** Fixed all three bugs in `tests/security-regression.integration.ts`. All 6 original + 10 new tests now pass.

**Files changed:** `tests/security-regression.integration.ts`

---

### REM-07 — Provider activation runbooks created

**Finding:** No owner-executable runbooks existed documenting exactly how to activate each provider.

**Action:** Created `docs/integrations/PROVIDER-ACTIVATION-RUNBOOKS.md` covering Meta Facebook Pages, Meta Instagram, LinkedIn Personal, and LinkedIn Community. Each runbook includes: prerequisites, App Review requirements, test-user restrictions, exact redirect URI requirements, required env vars, authorization verification procedure, token expiration/revocation behavior, connection removal procedure, publishing restrictions, and outstanding dependencies.

**Files changed:** `docs/integrations/PROVIDER-ACTIVATION-RUNBOOKS.md` (new)

---

## Documentation Updated This Release

| Document | Change |
|---------|--------|
| `docs/security/CREDENTIAL-VAULT-ASSESSMENT.md` | CV-03 marked RESOLVED; failure behavior table updated |
| `docs/security/OAUTH-SECURITY-ASSESSMENT.md` | LinkedIn scope enforcement updated; `checkRequiredScopes` documented; OA-01 partially resolved; stage count corrected to 15 |
| `docs/security/DEPENDENCY-AUDIT.md` | Package manager confirmed as npm; SBOM section updated with actual generation details; secret scanning status updated; CI gates consolidated |
| `docs/engineering/PRODUCTION-READINESS.md` | Assessment date updated; scope validation, test count, and security automation status updated |
| `docs/integrations/PROVIDER-ACTIVATION-RUNBOOKS.md` | New |

---

## Full Regression Results (M06.05.2)

| Suite | Pass | Fail | Skip | Notes |
|-------|------|------|------|-------|
| Unit tests (`npm test`) | 104 | 0 | 1 | S3 env-gated; unchanged from M06.05.1 |
| Integration tests (`npm run test:integration`) | 125 | 0 | 0 | +16 from baseline of 109 (all security regression) |
| Typecheck (`npm run typecheck`) | ✅ | — | — | 0 errors |
| Lint (`npm run lint`) | ✅ | — | — | 0 errors; 5 pre-existing warnings |
| Build (`npm run build`) | ✅ | — | — | 29 routes |
| Validate assets | ✅ | — | — | 20/20 canonical masters |
| Dependency audit | ✅ | — | — | 0 vulnerabilities (430 packages) |

**Total: 229 tests executed; 229 pass; 1 env-gated skip.**

E2E (Playwright) not run this cycle — requires a live Postgres cluster with Docker. Previous pass: 54 tests / 2 specs. No E2E-touching changes in this release.

---

## Unresolved Findings (unchanged from M06.05.1)

| ID | Finding | Gate |
|----|---------|------|
| R01 | No MFA | Public launch |
| R02 | `unsafe-inline` on script-src | Public launch |
| R03 / OA-01 (Meta) | Meta granted scopes not verified at connect time (Phase 07) | Gate C |
| R05 | ~~No automated secret scanning~~ → **RESOLVED (REM-05)** | — |
| R06 | ~~No SBOM~~ → **RESOLVED (REM-05)** | — |
| R07 | No penetration test | Public launch / Gate B independent requirement |
| R08 | Key material in environment | Gate B |
| R09 | Provider deauth callbacks | Gate C |
| CV-03 | ~~`ENCRYPTION_KEYS_PREVIOUS` not validated at startup~~ → **RESOLVED (REM-03)** | — |
| OA-02 | Provider deauth/data-deletion callbacks not implemented | Gate C |

---

## Candidate SHA

Candidate commit pending push. Branch: `security-m06.05.1`.

## Residual Risk

- Independent penetration test has not been performed. Automated security regression tests do not substitute (Gate B/public launch blocker).
- Meta granted scope verification remains carry-forward — currently mitigated by `PUBLISHING_ENABLED=false` and capability-gate enforcement.
- Key material in environment (not HSM/KMS): accepted for private phase; documented upgrade path exists.

## Remaining Operator Gates Before First Live Provider Connection (Gate C)

1. ❌ Meta developer app: Business Verification + App Review for `pages_manage_posts` and `instagram_content_publish`.
2. ❌ Meta: test Page + eligible Professional Instagram account shared as business assets.
3. ❌ LinkedIn: `Share on LinkedIn` product approved on the "S2S2S Personal" LinkedIn app.
4. ❌ Owner browser test on `s2s2s.mitterbergerlab.at` (physical device login — M06.04.2 carry-forward).
