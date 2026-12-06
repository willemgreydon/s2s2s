# s2s2s — Credential Vault Security Assessment

**Date:** 2026-12-06 (M06.05.2 — updated)
**Scope:** `lib/server/vault.ts`, `lib/server/credentials.ts`, `scripts/rotate-keys.ts`, `docs/engineering/CREDENTIAL-VAULT.md`
**Method:** Code review against OWASP ASVS V6 (Stored Cryptography) and V2 (Authentication)

---

## Implementation Summary

The vault uses AES-256-GCM via Node's built-in `crypto` module (no custom algorithm). Every sealed envelope includes a randomly generated 12-byte IV, an authentication tag, and additional authentication data (AAD) derived from the credential's stable context tuple — workspace, provider, category, credential row ID, grant ID, account ID.

---

## Assessment Results

### Encryption at Rest

| Control | Implementation | Status |
|---------|---------------|--------|
| Algorithm | AES-256-GCM | ✅ Authenticated encryption; 256-bit key |
| IV generation | `randomBytes(12)` per envelope | ✅ Unique per seal; no IV reuse risk |
| Authentication tag | 128-bit GCM tag covers ciphertext + AAD | ✅ |
| Key source | 64-hex env var (`ENCRYPTION_KEY`); validated at startup | ✅ Never in source or database |
| Key length enforcement | `hexKey()` rejects anything not matching `/^[a-fA-F0-9]{64}$/` | ✅ |

### Context Binding (AAD — AUTH-07)

The AAD is a canonical, order-independent JSON serialization of `{a: accountId, c: category, g: grantId, i: credentialId, p: provider, w: workspaceId}`. A valid envelope copied to a different workspace/account/provider row fails to open with a GCM authentication error.

**Tested:** `vault.test.ts` test `'wrong context (cross-workspace / cross-account) is rejected (AUTH-07)'` explicitly asserts throws for wrong `workspaceId`, wrong `accountId`/`credentialId`, and wrong `provider`.

| Attack | Outcome |
|--------|---------|
| Envelope from WS-A opened with WS-B context | GCM auth failure — throws |
| Envelope from account acc-1 opened as acc-2 | GCM auth failure — throws |
| Envelope from facebook opened as linkedin | GCM auth failure — throws |
| Tampered ciphertext | GCM auth failure — throws |
| Tampered auth tag | GCM auth failure — throws |
| Wrong key (no historical key) | Error: "No decryption key available" |

### Key Versioning

| Control | Implementation | Status |
|---------|---------------|--------|
| Active key ID | `ENCRYPTION_KEY_ID` (default `k1`) | ✅ |
| Historical keys | `ENCRYPTION_KEYS_PREVIOUS` JSON map `{kid: hex}` | ✅ Rotation without forced immediate re-encryption |
| Key ID in envelope | `v2:<kid>:...` | ✅ Each envelope self-describes its key |
| `keyById()` lookup | Checks active key first, then historical map; throws if kid not found | ✅ |
| New seals | Always under active key | ✅ |

### Key Rotation

Rotation script (`scripts/rotate-keys.ts`) works as:
1. Enumerate all envelopes not yet under the active key.
2. Decrypt with the historical key for that kid.
3. Re-encrypt under the active key.
4. **Verify** the new envelope decrypts to the same plaintext before persisting.
5. Persist under a `cred_version` CAS fence — a concurrent refresh never clobbered.

**Tested:** Integration test in `provider-auth.integration.ts` (key rotation with 7 credentials + 5 account tokens; 0 undecryptable). `dry-run` mode is default.

**Limitation:** Keys live in environment variables, not an HSM or dedicated secrets manager. Vercel production env var scoping is the primary protection.

### Nonce Uniqueness

Each call to `seal()` calls `randomBytes(12)`. With AES-256-GCM, IV reuse with the same key would be catastrophic (key recovery possible). The 96-bit random IV gives negligible collision probability across any realistic number of seals (~2^48 seals before 50% collision probability). Acceptable for this scale.

### Workspace Isolation

The `workspaceId` field is part of the AAD, binding every credential to its workspace at the cryptographic level. No application-layer check is needed to prevent cross-workspace envelope reuse — the GCM tag fails first. This is a defense-in-depth property: even if a query bug exposed a cross-workspace credential row, it would not decrypt in the wrong workspace context.

### Sensitive Data Redaction

| Location | Secret handling |
|----------|-----------------|
| API responses | Never contain plaintext token |
| Audit events | Counts and types only; no token values |
| Outbox events | No credential content |
| `publication_attempts` / `publication_receipts` | No credential content |
| Worker logs | `openAccountToken` returns plaintext only in-process at dispatch; never logged |
| Rotation CLI | Counts only; no token or key values printed |

**Verification:** Grep confirms no route handler or response body serializes `encrypted_token`, `token_envelope`, or any vault `seal()`/`open()` call result.

### Failure Behavior

| Scenario | Behavior |
|----------|----------|
| Tampered ciphertext/tag | `open()` throws — no partial plaintext |
| Wrong key / unknown kid | `open()` throws — no silent fallback |
| Wrong AAD context | `open()` throws — no silent fallback |
| `ENCRYPTION_KEY` missing or invalid | `loadServerEnv()` throws at process startup |
| `ENCRYPTION_KEYS_PREVIOUS` invalid JSON | `validateVaultConfig()` throws at process startup (M06.05.2) |
| Undecryptable credential during rotation | Reported and flagged for reauth; not replaced |

### Token Expiry & Revocation

- `access_expires_at` tracked per credential; `deriveCredentialState()` returns `expired`/`expiring`/`valid`.
- `needs_reauth` state set on `invalid_grant` refresh outcome or `AUTHORIZATION_REQUIRED` publish failure.
- `accounts.status = 'needs_reauth'` gates the worker (`status='connected'` required to claim).
- Revocation on account disconnect: account status set to `disconnected`.

---

## Findings

| ID | Finding | Severity | Recommendation |
|----|---------|----------|----------------|
| CV-01 | No HSM/KMS for key material | Medium | Acceptable for current private phase; Vercel env var scoping is the control. Upgrade path: Vercel KMS or external secret manager before public launch |
| CV-02 | Legacy v1 envelopes have no AAD (pre-Phase-05) | Low | Flagged `legacy:true`; reauth path exists; v1 never produced. Will drain as accounts reauthorize |
| CV-03 | `ENCRYPTION_KEYS_PREVIOUS` not validated at startup | Low | **RESOLVED (M06.05.2)** — `validateVaultConfig()` added to `lib/server/vault.ts`, called from `loadServerEnv()`. Validates JSON structure, key identifiers, 64-hex format, duplicate kid, and active-kid collision. Fails closed at startup; never exposes key material. 6 regression tests in `tests/security-regression.integration.ts`. |

---

## Verdict

**PASSED** for private phase and Gate B (live credential storage). The vault implementation is cryptographically sound with AES-256-GCM, context-binding AAD, key versioning, and CAS-fenced rotation. Verified by existing test suite with 7 unit tests and integration rotation tests. Finding CV-03 is a minor operational hardening item (not a security vulnerability).
