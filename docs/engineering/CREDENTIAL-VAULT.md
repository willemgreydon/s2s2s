# Credential Vault (Phase 05)

Server-only authenticated encryption for provider secrets. Implementation:
`lib/server/vault.ts`. Rotation CLI: `scripts/rotate-keys.ts`.

## Encryption
AES-256-GCM via Node's `crypto`. No custom algorithm. The authentication tag
covers both the ciphertext and the **associated data (AAD)** derived from the
credential's stable context, so an envelope only opens in the exact context it
was sealed for.

## Envelope format
```
v2:<kid>:<iv_hex>:<tag_hex>:<ciphertext_hex>
```
- `kid` — the key id that sealed it (key versioning).
- `iv` — 12 random bytes, unique per envelope (never reused with a key).
- `tag` — GCM authentication tag.
- Legacy `v1:<iv>:<tag>:<ct>` (pre-Phase-05, single key, no AAD) is still readable via `openLegacyOrContext`, flagged `legacy` so lifecycle code can require re-encryption/reauth. v1 is never produced.

## Context binding (AAD)
Canonical, order-independent JSON of the context fields:
`{ workspaceId, provider, category, credentialId, grantId?, accountId? }`.
A valid envelope copied into another workspace/provider/account row fails to
open (AUTH-07). `credentialId` is the **credential row id** (or the account id
for an account token) — stable, never a mutable field. This is the one subtle
invariant: sealing and every reconstruction (refresh, rotation) must agree on
`credentialId`, or the credential becomes undecryptable.

## Keys
- **Active key**: `ENCRYPTION_KEY` (32 bytes / 64 hex), id `ENCRYPTION_KEY_ID` (default `k1`). Seals all new envelopes.
- **Historical keys**: `ENCRYPTION_KEYS_PREVIOUS` — JSON `{ "<kid>": "<64hex>" }` — decrypt old envelopes during/after rotation.
- Keys come from the environment, never source or the app database. **Do not store encryption keys in the same database as the credentials they protect.**

## Where credentials live
| Material | Store | Context category |
|---|---|---|
| Account access token (worker-used) | `accounts.encrypted_token` | `account_token` |
| Authorizing user grant token | `provider_credentials` | `user_grant` |
| Rotating refresh token (future providers) | `provider_credentials` | `refresh_token` |
| Per-destination discovery token (transient) | `provider_discovered_accounts.token_envelope` | `discovered` |
| PKCE verifier (transient) | `provider_authorization_transactions.pkce_verifier_enc` | `pkce` |

## Decryption boundary
All decryption is in the vault, server-side only. No UI component, arbitrary
route handler, API response, outbox event, attempt row or audit log ever
receives a plaintext credential. The worker opens the account token only through
`openAccountToken` at the dispatch boundary.

## Key rotation (`npm run rotate-keys`)
Dry-run by default; `-- --execute` to write. For each envelope not already under
the active key: decrypt with its `kid` (historical key), re-encrypt under the
active key, **verify the new envelope decrypts to the same plaintext before
counting it**, and persist under a compare-and-swap on `cred_version` so a
concurrent refresh is never clobbered. A credential that cannot be decrypted is
**reported and flagged for reauthorization — never replaced with a placeholder**.
Legacy v1 account tokens are reported for reauth, not force-migrated (no key is
available to the database; decryption needs the running app).

## Backup & recovery requirements
- Back up `ENCRYPTION_KEY` (and any historical keys) in a secrets manager separate from the database backups. Losing the active key with no historical key makes every v2 envelope unrecoverable — connections must be re-authorized.
- Rotate by: add the new key as active, keep the old as `ENCRYPTION_KEYS_PREVIOUS`, run `rotate-keys --execute`, verify `0 undecryptable`, then retire the old key.
- Never log a key or a token. The rotation CLI prints only counts.

## Failure handling
| Situation | Behavior |
|---|---|
| Tampered ciphertext / tag | open throws (GCM auth failure) |
| Wrong key / no historical key for `kid` | open throws |
| Wrong context (cross-workspace/account) | open throws |
| Legacy v1 envelope | opens, `legacy:true` → recommend reauth |
| Undecryptable during rotation | reported, flagged for reauth, not replaced |
