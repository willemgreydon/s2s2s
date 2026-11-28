# Phase 05 — Provider Authorization, Credential Vault & Integration Architecture — Report

**Branch:** `phase-05-provider-authorization` · **Date:** 2026-11-28 · **Predecessor:** Phase 04 (`4ea176b`, verified).

## A. Executive result
Implemented the provider authorization foundation: a typed provider registry; a
durable, single-use, session/provider-bound OAuth transaction lifecycle; a
versioned, context-bound credential vault with key rotation; authorization
grants + explicit account selection with stable-identity/substitution
protection; a provider-aware, fenced refresh engine; an unknown-by-default
capability registry; a derived connection lifecycle; a narrow worker credential
resolver integrated into the Phase-04 engine; and the **durable multi-stage
provider operation journal** deferred from Phase 04. No real provider traffic
occurred; all provider I/O is exercised against deterministic fakes.

## B. Final authorization architecture
See `docs/engineering/PROVIDER-AUTHORIZATION.md` and `CREDENTIAL-VAULT.md`. Key
modules: `lib/shared/providers.ts`, `lib/server/{registry,oauth,vault,connections,capabilities,credentials,operations}.ts`, `scripts/rotate-keys.ts`, migration `0005`.

## C. Provider authorization matrix
| Provider | Strategy | Account type | PKCE | Refresh | Needs app access | Credential status | Capability status | Verified by |
|---|---|---|---|---|---|---|---|---|
| Facebook | meta_facebook_login | facebook_page | No (confidential client; documented) | token_exchange (long-lived) | App Review (pages_manage_posts), Business Verification | sealed v2 account token | unknown-by-default | fake exchange + unit/integration |
| Instagram | meta_facebook_login (via Pages) | instagram_professional | No | token_exchange | App Review (instagram_content_publish) | sealed v2 account token | unknown-by-default | fake exchange + integration |
| LinkedIn | linkedin_oidc | linkedin_member | No (confidential client; documented) | reauth (member) | Share product; org needs Community Mgmt + review | sealed v2 account token | unknown-by-default | fake exchange + integration |
Implemented contracts are separated from live verification: **no live provider verification has occurred** (UNVERIFIED pending operator app setup).

## D. Authorization invariant matrix
| ID | Invariant | Enforcement | Test |
|---|---|---|---|
| AUTH-01 | Workspace ownership | composite workspace FKs on all new tables | migration + isolation suites |
| AUTH-02 | Explicit authorization | `channels.manage` at start + recheck at callback/connect | start/connect routes |
| AUTH-03 | Transaction binding | state digest + user + session binding in `consumeTransaction` | single-use test |
| AUTH-04 | Replay prevention | single-use `pending→consumed` UPDATE + expiry | single-use / concurrent-callback tests |
| AUTH-05 | Provider binding | provider stored in tx; callback cannot override; endpoint from registry | wrong-provider test |
| AUTH-06 | Credential confidentiality | vault-only decryption; secret-free responses/outbox/audit | vault tests; channels responses |
| AUTH-07 | Credential integrity | AES-256-GCM + AAD context binding | vault tamper/context tests |
| AUTH-08 | Verified capabilities | unknown-by-default; worker gate | capability test; worker gate test |
| AUTH-09 | Destination stability | immutable-identity trigger + reconnect substitution reject | substitution test + DB trigger |
| AUTH-10 | Credential lifecycle | status/expiry preflight blocks dispatch | Phase-04 preflight + resolver |
| AUTH-11 | Refresh concurrency | refresh lease + CAS on `cred_version` | LOCKED/STALE tests |
| AUTH-12 | Safe execution | Phase-04 fence + kill-switch preserved | existing 43 tests still pass |
| AUTH-13 | Durable operations | operation journal intent/resume/fence | journal + recovery tests |
| AUTH-14 | Auditable changes | `provider.*` audit events | routes + services emit audit |
| AUTH-15 | No unauthorized side effects | fakes only; `PUBLISHING_ENABLED` unset | whole suite |

## E. Security test results (all PASS against disposable Postgres)
1. OAuth state replay — rejected. 2. Concurrent callback consumption — exactly one wins. 3. Provider mix-up — wrong-provider callback rejected; endpoint from registry only. 4. Cross-workspace/account credential substitution — AAD rejects. 5. Credential tampering (ciphertext/tag) — rejected. 6. Concurrent refresh — `LOCKED`. 7. Refresh rotation uncertainty — stale `STALE` discarded; ambiguous → `needs_reauth`. 8. Reauthorization account substitution — `ACCOUNT_SUBSTITUTION`, identity preserved. 9. Unknown capability enforcement — worker blocked. 10. Multi-stage operation recovery — container reused, published once.

## F. Verification matrix
| Command | Result | Evidence |
|---|---|---|
| `npm run typecheck` | PASS | 0 errors |
| `npm run lint` | PASS | 0 errors; 7 pre-existing warnings (unchanged); 0 introduced |
| `npm test` (unit) | PASS | **31** (20 prior + 7 vault + 4 registry/PKCE) |
| `npm run test:integration` | PASS | **59** (43 prior + 16 Phase-05) |
| `npm run build` | PASS | 25 routes incl. `/api/channels{,/connect,/discovered}` |
| `npm run db:migrate` fresh | PASS | 0001–0005 apply; idempotent re-run no-op |
| Phase 04 → 05 upgrade | PASS | legacy account preserved; identity-locked; status-constrained |
| Identity immutability | PASS | external-id UPDATE raises |
| `npm run rotate-keys` dry-run + execute (k1→k2) | PASS | 7 credentials + 5 account tokens rotated, 0 undecryptable |
| Real provider traffic | NONE | fakes only; kill-switch intact |

All DB checks ran on a throwaway local Postgres 16 cluster (no Docker).

## G. Migration report
`0005_provider_authorization.sql`: adds `provider_authorization_transactions`,
`provider_grants`, `provider_credentials`, `provider_capabilities`,
`provider_discovered_accounts`, `provider_operations`; evolves `accounts`
(grant link, client-config, capabilities timestamp, status CHECK, immutable
external-identity trigger); retires `oauth_states` (left in place, unused).
Fresh apply, Phase-04 upgrade, idempotent re-run, legacy-account preservation
and cross-workspace rejection all verified. Migrations 0001–0004 unchanged. No
credentials fabricated or migrated in SQL; undecryptable legacy credentials are
flagged for reauthorization, never replaced.

## H. External setup requirements (tracked blockers)
See `docs/integrations/PROVIDER-SETUP.md`. Meta App Review + Business
Verification; IG professional accounts linked to Pages; LinkedIn Share/Community
Management product approval; real `ENCRYPTION_KEY` + provider client credentials
in the server environment; `PUBLISHING_ENABLED=true` only after sign-off.

## I. Remaining risks
- Live provider authorization, token exchange, refresh, revocation and publishing are **UNVERIFIED** (no real traffic by design).
- Meta granted-scope verification (`/me/permissions`) not fetched → capabilities stay UNKNOWN until verified; conservative and honest.
- Carried Phase-04 blockers remain (MFA before internet-facing prod; CSP nonce; production media; legacy asset remediation; real-provider reconciliation; Docker/CI unverified here).
- A real refresh-token-rotating provider isn't among the three; that path is tested only via fakes.

## J. Git status
Branch `phase-05-provider-authorization`; committed after verification (see STATE.md). Remote push NOT performed.

## K. Phase 06 readiness
The operation journal, capability registry and credential resolver give media
infrastructure durable checkpoints (upload session/container ids), per-account
media-capability evidence, and a narrow credential boundary. No authorization
deficiency blocks Facebook/Instagram/LinkedIn publishing; the remaining gaps
(provider `inspect`/reconcile and resumable uploads wired into real adapters)
are Phase 07–09. See STATE.md Phase 06 handover.
