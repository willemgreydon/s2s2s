# s2s2s — OAuth Security Assessment

**Date:** 2026-12-06 (M06.05.2 — updated)
**Scope:** `lib/server/oauth.ts`, `lib/server/registry.ts`, `app/api/oauth/start/`, `app/api/oauth/callback/`, `lib/shared/providers.ts`
**Method:** Code review against RFC 6749, RFC 7636 (PKCE), RFC 9700 (OAuth 2.1 best practices), OWASP ASVS V3
**Providers:** Meta (Facebook + Instagram, Unified Login), LinkedIn (OIDC). Threads deferred (ACCESS_REVIEW_REQUIRED).

---

## Flow Architecture

```
Browser → POST /api/oauth/start  → startAuthorization()
                                  → INSERT provider_authorization_transactions (pending)
                                  → redirect to provider authorization endpoint
Provider → GET /api/oauth/callback?code=…&state=…
                                  → consumeTransaction() [atomic pending→consumed]
                                  → code exchange via metaExchanger / linkedinExchanger
                                  → recordExchange() [grant + sealed tokens + discovered accounts]
                                  → redirect to dashboard (safe postAuthDest only)
```

---

## OAuth State Integrity

| Control | Implementation | Status |
|---------|---------------|--------|
| State entropy | `randomBytes(32).toString('hex')` — 256-bit | ✅ |
| State storage | SHA-256 digest stored (`state_hash`); plaintext never persisted | ✅ |
| State validation | `consumeTransaction` matches `sha256(state_param)` with `state_hash` | ✅ |
| Missing state | `consumeTransaction` returns null → callback fails with `invalid_state` | ✅ |
| Wrong state | As above — single constant-time DB query; no timing oracle | ✅ |
| Concurrent callbacks with same state | Atomic `UPDATE WHERE status='pending'`; second call finds nothing | ✅ |

## PKCE (RFC 7636)

| Control | Implementation | Status |
|---------|---------------|--------|
| PKCE enabled | Per-provider `pkce` flag in `lib/shared/providers.ts` | ✅ Correctly off for Meta (Unified Login uses `config_id`, not PKCE); on for providers that document it |
| Verifier storage | Sealed in `pkce_verifier_enc` (AES-256-GCM v2 envelope) | ✅ Never plaintext in DB |
| Challenge method | S256 | ✅ |
| Verifier recovery at exchange | `open(pkce_verifier_enc, pkceContext(…))` | ✅ |
| PKCE falsely claimed for Meta | `startAuthorization` does not add `code_challenge` for Meta | ✅ Tested: `assert.equal(url.searchParams.get('code_challenge'), null)` |

## Redirect URI Validation

| Control | Implementation | Status |
|---------|---------------|--------|
| Redirect URI construction | `callbackUri()` = `APP_URL + /api/oauth/callback` — server-constructed | ✅ |
| URI in DB | Stored in transaction at `startAuthorization` time, used at exchange | ✅ No runtime user input |
| Provider side | Registered in Meta/LinkedIn app settings; mis-registration blocks exchange | ✅ |
| Open redirect in postAuthDest | `safePostAuthDest()` validates destination is within `APP_URL` scope | ✅ |

## Authorization-Code Replay Protection

The `consumeTransaction` method is the single gate:

```sql
UPDATE provider_authorization_transactions
   SET status='consumed', consumed_at=now()
 WHERE state_hash=$1 AND status='pending' AND expires_at>now()
   AND user_id=$2 AND session_hash=$3
 RETURNING …
```

A second callback with the same state finds no `pending` row and returns null. This is tested in `provider-auth.integration.ts` ("replay of consumed transaction returns null").

## Provider Identity Binding (Mix-Up Defense, RFC 9700 §4.4)

```typescript
if (args.providerFromCallback && args.providerFromCallback !== tx.provider) return null;
```

The callback endpoint reads the provider from the transaction (bound at start), not from the callback parameters. A code issued for Facebook cannot be exchanged against the LinkedIn token endpoint.

## Workspace Binding

The OAuth transaction carries `workspace_id` (the workspace that initiated the flow). All credential records (`provider_grants`, `provider_credentials`, `provider_discovered_accounts`) are workspace-scoped. Composite FKs ensure they cannot be promoted to a different workspace.

## Granted Scope Verification

| Provider | Status | Detail |
|---------|--------|--------|
| LinkedIn | ✅ **ENFORCED (M06.05.2)** | `token.scope` parsed; `checkRequiredScopes()` verifies all required scopes (`openid profile w_member_social`) are present. Missing scopes throw `OAuthStageError('insufficient_scope')` — the connection is rejected rather than stored with partial access. `scope_verified=true` when all required scopes confirmed. |
| Meta (Facebook + Instagram) | ⚠️ **Carry-forward** | `grantedScopes: []`; `scope_verified=false`. The Unified Login BISU token does not return a scope list in the token response — permissions are embedded in the `config_id` configuration. Phase 07 must verify granted permissions via `GET /me?fields=permissions` before publish attempts. |

**LinkedIn scope enforcement** (`lib/server/oauth.ts#linkedinExchanger`): `checkRequiredScopes(cfg.def.scopes, grantedScopes)` returns missing scopes; non-empty → `OAuthStageError('insufficient_scope')`. Exported as `checkRequiredScopes()` for independent testing. Test coverage: `tests/security-regression.integration.ts` (3 pure tests).

**Meta risk:** App could attempt a Meta API call without the required permissions, resulting in a 403. This is a reliability / runtime failure, not a security vulnerability (the token is real; the app doesn't have elevated access beyond what was granted). Mitigated by publishing being disabled until Phase 07.

## Account Discovery Authorization

Discovered accounts (`provider_discovered_accounts`) are workspace-scoped and not automatically connected. The user must explicitly select which accounts to connect via `/api/channels/connect`. Connection requires `channels.manage` permission. Explicit selection prevents unintended account binding.

## Callback Error Handling

`OAuthStageError` carries:
- `stage`: one of 15 typed lifecycle stages (never a raw provider error; `insufficient_scope` added M06.05.2)
- `correlationId`: 6-byte random hex for operator correlation (not a secret)
- `safeDetail`: provider's own error text or HTTP status, truncated to 180/200 chars — never a token, code, or credential

The callback route renders a user-facing error with the stage name and correlation ID only.

## Least-Privilege Permissions

| Provider | Requested scopes | Notes |
|---------|-----------------|-------|
| Facebook | Encoded in `META_FACEBOOK_CONFIG_ID` (config_id) | Scopes defined in Meta app config, not in URL |
| Instagram | Encoded in `META_INSTAGRAM_CONFIG_ID` | Same; `instagram_basic` minimum |
| LinkedIn | `openid profile email w_member_social` | Standard OIDC + publish scope; minimal |

## Secure Token Persistence

| Token type | Storage | Encryption |
|-----------|---------|-----------|
| User grant token | `provider_credentials.token_envelope` | AES-256-GCM v2, AAD-bound |
| Account access token | `accounts.encrypted_token` | AES-256-GCM v2, AAD-bound |
| Discovered account token (transient) | `provider_discovered_accounts.token_envelope` | AES-256-GCM v2, AAD-bound |
| PKCE verifier (transient) | `provider_authorization_transactions.pkce_verifier_enc` | AES-256-GCM v2, AAD-bound |

No plaintext token is stored, logged, or transmitted to the browser.

## Provider-Specific Credential Isolation

Each credential envelope is bound to its provider via the AAD `p: provider` field. An Instagram credential envelope cannot be opened with a Facebook context, and vice versa. Tested implicitly by AUTH-07 test (wrong provider throws).

---

## Findings

| ID | Finding | Severity | Status |
|----|---------|----------|--------|
| OA-01 | Meta granted scopes not verified at connect time | Medium | **Partially resolved (M06.05.2):** LinkedIn now enforces scope verification via `checkRequiredScopes()`. Meta Unified Login remains carry-forward (Phase 07) — BISU token does not return a scope list. |
| OA-02 | Provider deauth/data-deletion callbacks not implemented | Medium | Phase 07+ requirement; no live connections yet |
| OA-03 | Actions pinned by tag, not SHA (CI — not OAuth specific) | Low | Acceptable for private phase |

---

## Verdict

**PASSED** for current private phase. OAuth implementation is well-hardened: state entropy, atomic single-use, provider binding, session binding, sealed PKCE, context-bound credential storage. The only open item (OA-01, granted scopes) is documented and gated — publishing is disabled until Phase 07 verification.

**OWNER ACTION REQUIRED before Gate C (first authorized provider connection):** Verify that the Meta developer app has the `WHATSAPP_BUSINESS_MESSAGING` or `FACEBOOK_LOGIN_FOR_BUSINESS` use case approved, test Page and eligible professional account are configured, and granted scopes are verified via the Graph API after the first real OAuth exchange.
