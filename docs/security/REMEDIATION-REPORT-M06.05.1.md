# s2s2s — Remediation Report M06.05.1

**Date:** 2026-12-06
**Branch:** `security-m06.05.1`
**Author:** Security engineering pass — M06.05.1

---

## Remediations Applied This Release

### REM-01 — Dependency vulnerability fix (cross-spawn critical + minimatch low)

**Finding:** `npm audit` identified `cross-spawn 7.0.0–7.1.0` (critical, CWE-78 Windows command injection in `eslint` tooling) and `minimatch 11.0.6–11.0.9` (low, proto key cache bypass in `@typescript-eslint`).

**Action:** `npm audit fix` applied — patch-level bumps: `cross-spawn 7.0.6→7.1.2`, `minimatch 11.0.9→11.0.10`. Both are devDependencies; production runtime was already clean.

**Result:** `npm audit` now reports `0 vulnerabilities` across 430 packages.

**Files changed:** `package-lock.json`

### REM-02 — CI dependency audit gate made blocking

**Finding:** CI had `npm audit --audit-level=high || true` — the `|| true` made dependency audit failures non-blocking, allowing known CVEs to ship.

**Action:** Removed `|| true`. Gate is now blocking on `high+` severity.

**Files changed:** `.github/workflows/ci.yml`

---

## Documentation Produced This Release

| Document | Location | Purpose |
|---------|---------|---------|
| Application Threat Model (expanded) | `docs/security/THREAT-MODEL.md` | Full app scope (Phases 02–06, 51 threats, STRIDE+ASVS) |
| Security Risk Register | `docs/security/RISK-REGISTER.md` | Persistent active/closed risk tracking |
| Dependency & Supply-Chain Audit | `docs/security/DEPENDENCY-AUDIT.md` | npm audit findings, lockfile, CI/CD, secret scanning |
| Credential Vault Assessment | `docs/security/CREDENTIAL-VAULT-ASSESSMENT.md` | AES-256-GCM, AAD, key versioning, rotation, failure modes |
| OAuth Security Assessment | `docs/security/OAUTH-SECURITY-ASSESSMENT.md` | State, PKCE, replay, mix-up, scope verification |
| Security Test Evidence | `docs/security/SECURITY-TEST-EVIDENCE.md` | Coverage map: automated tests vs owner-required vs not executed |
| Updated Production Readiness | `docs/engineering/PRODUCTION-READINESS.md` | Full gate reconciliation A/B/C/D with current status |

---

## Security Tests Added

**File:** `tests/security-regression.integration.ts`

New tests covering scenarios not previously in a dedicated security file:

| Test | Type |
|------|------|
| Vault AUTH-07: cross-workspace envelope rejected | Pure unit |
| Publishing fail-closed: `assertPublishingEnabled` throws without env var | Pure unit |
| CSRF: missing/wrong Origin rejected via `isAllowedOrigin` | Pure unit |
| Revoked session rejected after logout | Integration (requires DB) |
| OAuth replay: consumed state cannot be reused | Integration (requires DB) |
| OAuth expired transaction rejected | Integration (requires DB) |

All pure tests pass (`npm test` — 104 pass, 0 fail). Integration tests require a running Postgres cluster.

---

## Unresolved Findings (not remediated this release, documented in Risk Register)

| ID | Finding | Reason not fixed | Owner | Gate |
|----|---------|-----------------|-------|------|
| R01 | No MFA | Architecture extension; not implementable in a security patch release | Development | Public launch |
| R02 | `unsafe-inline` on script-src | No nonce pipeline; staged rollout (D14) | Development | Public launch |
| R03 | Meta granted scopes not verified | Phase 07 work; publishing disabled | Development | Gate C |
| R05 | No automated secret scanning in CI | No secrets found; tooling choice deferred | Development | Public launch |
| R06 | No SBOM | Build tooling; acceptable for private phase | Development | Public launch |
| R07 | No penetration test | Separate engagement; not in scope this release | External | Public launch |
| R08 | Key material in environment | No HSM available; Vercel secret protection in place | Infrastructure | Gate B |
| R09 | Provider deauth callbacks | Phase 07+ | Development | Gate C |
| CV-03 | `ENCRYPTION_KEYS_PREVIOUS` not validated at startup | Minor; first-use validation is acceptable | Development | Gate B |
| OA-01 | Meta granted scopes not verified | Same as R03 | Development | Gate C |
| OA-02 | Provider deauth callbacks | Same as R09 | Development | Gate C |

---

## M06.04.2 Owner Acceptance Gates (reconciliation)

The M06.04.2 session recorded two outstanding owner gates:

| Gate | Current status |
|------|---------------|
| Authenticated browser test on production | ❌ OWNER ACTION REQUIRED — not executed in this session; cannot be automated |
| `PUBLISHING_ENABLED` confirmed in Vercel production | ✅ VERIFIED in M06.04.2 session |

The unauthenticated acceptance gate from M06.04.2 remains open pending owner action.

---

## M06.05.2 Acceptance Requirements

Before M06.05.1 can be merged and the security-hardening branch accepted:

1. **Owner:** Run `npm run typecheck && npm test` on the branch — confirm 0 errors, ≥104 pass.
2. **Owner:** Review `docs/security/THREAT-MODEL.md` and `RISK-REGISTER.md` for accuracy.
3. **Owner:** Review `docs/engineering/PRODUCTION-READINESS.md` gate decisions.
4. **CI:** Verify `npm audit` passes in the PR (0 high+ vulnerabilities).
5. **Owner (optional, before Gate B):** Provision DB cluster and run `npm run test:integration tests/security-regression.integration.ts` — confirm 6 tests pass.
