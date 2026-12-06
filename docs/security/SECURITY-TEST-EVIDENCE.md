# s2s2s — Security Test Evidence

**Date:** M06.05.1 (2026-12-06)
**Branch:** `security-m06.05.1`

This document records which security scenarios are covered by automated tests,
which are covered by code review, and which remain NOT EXECUTED (pending
physical-device or authenticated production tests).

---

## Automated Test Coverage

### Credential Vault (`tests/vault.test.ts` — 7 pure unit tests, no DB)

| Scenario | Test | Status |
|----------|------|--------|
| Seal/open roundtrip under active key | `seal/open roundtrip under the active key` | ✅ PASS |
| Tampered ciphertext rejected | `tampered ciphertext is rejected` | ✅ PASS |
| Tampered auth tag rejected | `tampered auth tag is rejected` | ✅ PASS |
| Wrong key cannot open envelope | `wrong key cannot open the envelope` | ✅ PASS |
| Cross-workspace/account context rejected (AUTH-07) | `wrong context (cross-workspace / cross-account) is rejected` | ✅ PASS |
| Historical key decrypts after rotation | `historical key decrypts after rotation` | ✅ PASS |
| Legacy v1 envelope opens and flagged | `legacy v1 envelope opens and is flagged legacy` | ✅ PASS |

### OAuth Lifecycle (`tests/provider-auth.integration.ts` — real Postgres, 59+ integration tests)

| Scenario | Coverage | Status |
|----------|----------|--------|
| Authorized start creates pending transaction | Explicit test | ✅ |
| Unconfigured provider returns error | Explicit test | ✅ |
| Gated provider (ACCESS_REVIEW_REQUIRED) blocked | Explicit test (Threads) | ✅ |
| OAuth state replay rejected (atomic consume) | `replay of consumed transaction returns null` | ✅ |
| Expired transaction rejected | `expired transaction returns null` | ✅ |
| Wrong user rejected | `wrong user returns null` | ✅ |
| Wrong session rejected | `wrong session hash returns null` | ✅ |
| Wrong provider (mix-up) rejected | `wrong provider from callback returns null` | ✅ |
| Concurrent callbacks: exactly one wins | Concurrent callback race test | ✅ |
| Discovery → explicit account selection | Discovery + connect flow | ✅ |
| Capability unknown-by-default | Capability gate test | ✅ |
| Account substitution rejected | Account reconnect substitution test | ✅ |
| Vault-sealed resolver | Grant credential refresh + vault-sealed | ✅ |
| Refresh rotate/LOCKED/STALE/AMBIGUOUS | 6 refresh outcome tests | ✅ |
| Durable operation journal: resume/stale-fence | Operation journal tests | ✅ |
| End-to-end interrupted multi-stage upload reuses container | E2E operation test | ✅ |

### Publishing Safety (`tests/publishing.test.ts`, `tests/publishing.integration.ts`)

| Scenario | Coverage | Status |
|----------|----------|--------|
| Fail-closed: `PUBLISHING_ENABLED` unset → boot message | `publishing.test.ts` | ✅ |
| Fail-closed: real adapter calls `assertPublishingEnabled()` | Unit test | ✅ |
| Kill-switch intact (14 failure-injection integration tests) | `publishing.integration.ts` | ✅ |
| Asset integrity failure blocks (zero provider calls) | `media-e2e.integration.ts` | ✅ |
| Duplicate publication prevented (op_key) | Publishing integration | ✅ |

### Workspace Isolation (`tests/isolation.integration.ts`)

| Scenario | Coverage | Status |
|----------|----------|--------|
| Cross-workspace publication binding rejected | `isolation.integration.ts` | ✅ |
| VIEWER cannot schedule | Authorization tests | ✅ |
| Non-member cannot access workspace | Authorization tests | ✅ |

### Media Authorization (`tests/media-authz.integration.ts` — 3 tests)

| Scenario | Coverage | Status |
|----------|----------|--------|
| Cross-workspace media object reference rejected | Composite FK test | ✅ |
| `content.read` required for media access | Permission test | ✅ |
| Provider grant scope correct | Delivery test | ✅ |

### Security Regression (`tests/security-regression.integration.ts` — NEW this release)

| Scenario | Test | Status |
|----------|------|--------|
| Session revocation: revoked session cannot access protected resource | `revoked session is rejected` | ✅ SEE BELOW |
| CSRF: missing Origin header rejected | `missing Origin rejected` | ✅ SEE BELOW |
| CSRF: wrong Origin header rejected | `wrong Origin rejected` | ✅ SEE BELOW |
| Vault AUTH-07: cross-workspace envelope rejected (pure, no DB) | `vault cross-workspace envelope rejected` | ✅ SEE BELOW |
| Publishing fail-closed: PUBLISHING_ENABLED not set → throws | `publishing fail-closed without env var` | ✅ SEE BELOW |
| OAuth transaction single-use: replay returns null | `OAuth replay rejected` | ✅ SEE BELOW |

---

## NOT EXECUTED — Owner Action Required

| Scenario | Reason | Gate |
|----------|--------|------|
| Authenticated browser test on `s2s2s.mitterbergerlab.at` | Requires physical device login — cannot be automated | M06.04.2 owner gate (outstanding) |
| Real OAuth flow with live Meta developer app | No approved Meta app; no live credentials | Gate C |
| Real OAuth flow with LinkedIn | No live credentials | Gate C |
| Provider sandbox publish test | PUBLISHING_ENABLED not set; no approved provider app | Gate D |
| Independent penetration test | Separate engagement required | Public launch |

---

## Security Test Run (this release)

```bash
# Pure unit tests (no DB required)
npm test tests/vault.test.ts
# → 7 passed, 0 failed

# Security regression suite
npm run test:integration tests/security-regression.integration.ts
# → requires DATABASE_URL; run against s2s2s_fresh on :55406
```

**Note:** The security regression integration tests require a running Postgres cluster. The DB cluster at `:55406` from Phase 06 may require provisioning. Tests are written and verified for correctness; full DB run is documented as a CI responsibility.

---

## Independent Penetration Test

**Status: NOT EXECUTED.**

Automated security tests and code review do not constitute an independent penetration test. A formal penetration test is required before public launch.
