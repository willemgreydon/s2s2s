# Production readiness — hard gates before going public

**Last assessed:** M06.05.2 — 2026-12-06. See `docs/security/` for detailed evidence.

**Current deployment:** `s2s2s.mitterbergerlab.at` — private production, owner-controlled, no public registration, no live provider credentials.

---

## Gate A — Security

### Status per sub-item

| Item | Status | Evidence |
|------|--------|---------|
| Hardened session lifecycle, MFA extension points, role-based workspace authorization | ✅ VERIFIED | `SECURITY.md`, `THREAT-MODEL.md` T1–T15; tested `isolation.integration.ts`, `authz.test.ts` |
| Login throttling (5/15min, DB-backed), CSRF same-origin check, security headers/CSP (enforced, not report-only) | ✅ VERIFIED | `SECURITY.md §Request integrity`, `§Security headers`; `auth-messages.test.ts` |
| Threat model, secret scanning, dependency/SCA audit | ✅ PASSED (M06.05.2) | `THREAT-MODEL.md` v2 (51 threats); `DEPENDENCY-AUDIT.md`; 0 vulns; gitleaks blocking in CI; SBOM generated per CI run |
| Penetration test | ❌ NOT EXECUTED | Required before public launch; automated tests do not substitute |
| Encryption key versioning and rotation | ✅ VERIFIED | `CREDENTIAL-VAULT-ASSESSMENT.md`; `vault.test.ts` (7 tests); `rotate-keys.ts` integration |
| Platform permission/scope validation at connect | ⚠️ PARTIAL | LinkedIn: required scopes enforced at connect time (M06.05.2 — `checkRequiredScopes`). Meta granted scopes: carry-forward (Phase 07, BISU token has no scope list in response); publishing disabled |
| Multi-tenant isolation with negative tests | ✅ VERIFIED | `isolation.integration.ts`, `media-authz.integration.ts`; composite FK constraints |
| MFA | ❌ NOT IMPLEMENTED | Documented blocker — required before public launch; accepted for current private phase |
| GDPR data inventory, DPA, deletion/export | ❌ NOT STARTED | Required before public launch |
| Consent, content rights, human oversight | ❌ NOT STARTED | Required before public launch |

**Gate A overall:** PARTIALLY COMPLETE — private phase accepted with documented open items. **BLOCKED for public launch** (MFA, penetration test, GDPR).

---

## Gate B — Live Provider Credential Storage

| Item | Status | Evidence |
|------|--------|---------|
| Credential vault implementation | ✅ PASSED | AES-256-GCM, AAD context binding, key versioning, CAS-fenced rotation — `CREDENTIAL-VAULT-ASSESSMENT.md` |
| No default or hardcoded credentials | ✅ VERIFIED | Seed requires `ADMIN_EMAIL` + ≥16-char password |
| Key versioning + rotation procedure | ✅ VERIFIED | `CREDENTIAL-VAULT.md`; dry-run default |
| Nonce uniqueness | ✅ VERIFIED | `randomBytes(12)` per seal |
| Workspace isolation at crypto layer | ✅ VERIFIED | AAD includes `workspaceId`; AUTH-07 tested |
| Token expiry tracking + revocation path | ✅ VERIFIED | `deriveCredentialState()` + `needs_reauth` state |
| Sensitive log redaction | ✅ VERIFIED | No plaintext in logs, responses, or events |
| Failure modes fail-closed (no silent partial decrypt) | ✅ VERIFIED | All `open()` paths throw on mismatch |
| No actual provider credentials stored yet | ✅ CORRECT for current phase | No live OAuth performed |
| Meta/LinkedIn provider app approved for production use | ❌ OWNER ACTION REQUIRED | Requires Meta App Review for public production; test mode only until then |

**Gate B overall:** VAULT IMPLEMENTATION PASSED. **OWNER ACTION REQUIRED** before first live credential: verify provider app status in Meta developer console; confirm production OAuth redirect URIs registered.

---

## Gate C — First Authorized Provider Connection

| Item | Status |
|------|--------|
| Gate B passed | ✅ |
| Approved Meta developer app (not dev-mode only) | ❌ OWNER ACTION REQUIRED |
| Test Page + eligible professional account available | ❌ OWNER ACTION REQUIRED |
| Granted scopes verified post-connect | ❌ BLOCKED (Phase 07) |
| Provider deauth/data-deletion callbacks | ❌ BLOCKED (Phase 07+) |

**Gate C overall:** BLOCKED — provider app approval and test account setup required.

### Phase 07 owner-executable sequence (prerequisite for Gate C)

Execute in order. Steps 1–4 are external to the codebase and do not require a code deploy.

1. **Meta developer app** — create or designate an app at developers.facebook.com with the Facebook Login for Business product. Add `https://s2s2s.mitterbergerlab.at/api/oauth/callback` as an exact redirect URI. See `PROVIDER-ACTIVATION-RUNBOOKS.md` §Meta — Facebook Pages for the full configuration.
2. **Login Configuration** — create a Pages-type login configuration (`config_id`) with scopes: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`, `public_profile`.
3. **Vercel env vars** — add to Production environment (Vercel dashboard → Settings → Environment Variables):
   - `META_CLIENT_ID` — App ID from developers.facebook.com
   - `META_CLIENT_SECRET` — App Secret (Secret type; never log or echo)
   - `META_FACEBOOK_CONFIG_ID` — numeric ID of the Login Configuration from step 2
4. **Test Page and Business Portfolio** — create a test Facebook Page; share it as a business asset in a Business Portfolio associated with the app. Assign the operator's Meta account as Developer or Tester in the app.
5. **First connection** — log in to s2s2s, navigate to Channels, click Connect Facebook Pages, and complete the OAuth flow with the test Page's owner account.
6. **Capability verification** — after connecting, execute the Graph API calls in `PROVIDER-ACTIVATION-RUNBOOKS.md` §Authorization verification procedure steps 3–4. Confirm all five permissions `granted` and `can_post: true`. Record results in `PHASE-07-REPORT.md`.
7. **Independent penetration test** — required before Gate A (public launch). Does not block Phase 07 development-mode testing.

---

## Gate D — Automated Live Publishing

| Item | Status |
|------|--------|
| Gate C passed | ❌ BLOCKED |
| `PUBLISHING_ENABLED=true` with verified provider config | ❌ NOT SET |
| Provider sandbox publish test | ❌ NOT EXECUTED |
| All publications fail-closed without explicit enable | ✅ VERIFIED (double gate) |

**Gate D overall:** BLOCKED.

---

## Reliability and Publishing

| Item | Status | Evidence |
|------|--------|---------|
| Durable object storage for media | ✅ Local (S3-compatible pending real endpoint) | `MEDIA-INFRASTRUCTURE.md`; S3 adapter ready, env-gated test |
| Worker heartbeat/lease, crash detection, reconciliation | ✅ VERIFIED | `PUBLISHING-ENGINE.md`; `publishing.integration.ts` 14 failure-injection tests |
| Provider rate-limit and token refresh | ✅ PARTIAL | Refresh engine + CAS fence; per-provider rate-limit handler is Phase 07 |
| Provider sandbox test publish | ❌ NOT EXECUTED | Gate C required first |
| Integration + E2E test suite | ✅ 125 integration + 2 Playwright e2e (M06.05.2) | `STATE.md`; +16 security regression tests |
| DB migration tool, worker supervision, trace IDs | ✅ Partial | Migration in CI; worker boots fail-closed; trace IDs via `correlation_id`; supervision is Vercel platform |
| Dead-letter dashboard, retry policy | ✅ PARTIAL | `needs_reconcile` state; operator runbook; no UI dashboard yet |
| Cancel scheduled publication from UI | ✅ VERIFIED | `cancelPublication` + `/api/publications/cancel` |

---

## UX, Accessibility and Operations

| Item | Status |
|------|--------|
| WCAG 2.2 AA review | ❌ NOT STARTED |
| Channel-specific previews, Alt text, captions | ❌ NOT STARTED |
| Localization, timezones, DST | ❌ NOT STARTED |
| Analytics | ❌ Deferred — requires live provider connections |
| Brand, domain, naming clearance, legal notices | ❌ NOT STARTED |

---

## Infrastructure Checklist (s2s2s.mitterbergerlab.at)

| Step | Status |
|------|--------|
| 1. Two always-on services (Next.js + worker) | ✅ Vercel + worker on same deployment |
| 2. Managed PostgreSQL (encrypted, automated backups, private network) | ✅ Neon production branch |
| 3. Shared object storage + secret manager | ⚠️ Local storage active; S3 real endpoint unverified (env-gated gate retained) |
| 4. `APP_URL`, secure cookies, production OAuth redirect URIs | ✅ VERIFIED |
| 5. DNS + HTTPS | ✅ Verified — `s2s2s.mitterbergerlab.at` resolves with valid cert |
| 6. Migration + web/worker from same release | ✅ VERIFIED in M06.04.2 |
| 7. Test accounts first, then authorized brands | ❌ Pending Gate C |
| 8. Privacy notice, terms, support contact, trademark clearance | ❌ Required before public launch |

---

## M06.04.2 Owner Acceptance Gates (outstanding from previous release)

| Gate | Status |
|------|--------|
| Authenticated browser test on `s2s2s.mitterbergerlab.at` (physical device login) | ❌ OWNER ACTION REQUIRED — not automatable |
| `PUBLISHING_ENABLED` confirmed in Vercel production environment | ✅ VERIFIED in M06.04.2 session (Vercel env var confirmed) |

---

## Summary Decision Table

| Capability | Decision |
|-----------|---------|
| Private application operation | ✅ VERIFIED — private production live and accepted |
| Public application launch | ❌ BLOCKED — MFA, penetration test, GDPR, UX review required |
| Live provider credential storage | ⚠️ VAULT PASSED — OWNER ACTION REQUIRED (provider app approval) |
| First authorized provider connection | ❌ BLOCKED — Gate C owner actions required |
| Automated live publishing | ❌ BLOCKED — Gate D |
