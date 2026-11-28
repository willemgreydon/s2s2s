# Provider Authorization Architecture (Phase 05)

Canonical reference for how s2s2s connects brand workspaces to external social
accounts, protects the credential lifecycle, and authorizes the publishing
engine. Companion: `CREDENTIAL-VAULT.md` (encryption), `PUBLISHING-ENGINE.md`
(execution + operation journal), `../integrations/PROVIDER-SETUP.md` (operator setup).

## Principles (enforced, not aspirational)
- **Every connection has an identity** — `accounts.id` is stable; `(provider, provider_account_id, workspace_id)` is immutable (DB trigger).
- **Every authorization has an explicit scope** — requested scopes ≠ granted scopes; granted scopes ≠ capability.
- **Every credential has a protected lifecycle** — sealed, versioned, context-bound; refresh is fenced.
- **Every capability has evidence** — unknown by default; a format is supported only with verified evidence.
- **Every destination remains stable** — reauthorization updates credentials, never identity.
- **OAuth success is never publishing authorization.**

## Components
| Concern | Where |
|---|---|
| Provider registry (secret-free) | `lib/shared/providers.ts` (`PROVIDERS`, `CAPABILITIES`) |
| Server config + PKCE + URL building | `lib/server/registry.ts` |
| OAuth transaction lifecycle + exchange | `lib/server/oauth.ts` |
| Credential vault (seal/open/keys) | `lib/server/vault.ts` |
| Connection lifecycle (select/reauth/disconnect) | `lib/server/connections.ts` |
| Capability evidence | `lib/server/capabilities.ts` |
| Worker credential resolver + refresh | `lib/server/credentials.ts` |
| Operation journal | `lib/server/operations.ts` |
| Key rotation CLI | `scripts/rotate-keys.ts` |
| Schema | `db/migrations/0005_provider_authorization.sql` |

## Authorization sequence (discovery → explicit selection)
```mermaid
sequenceDiagram
  participant U as User (channels.manage)
  participant S as s2s2s
  participant P as Provider
  U->>S: GET /api/oauth/start?provider&workspaceId
  S->>S: authn + permission + registry config
  S->>S: durable transaction (state digest, sealed PKCE*, session+user+provider binding)
  S-->>U: 302 provider authorize URL
  U->>P: consent
  P-->>S: GET /api/oauth/callback?code&state
  S->>S: consume tx (single-use, expiry, user+session+provider bound)
  S->>S: recheck channels.manage (consent never bypasses authz)
  S->>P: exchange code (bound provider endpoint only)
  P-->>S: token + discovered accounts
  S->>S: persist grant + sealed user token + discovered rows (NOT connected)
  S-->>U: 302 /app?view=channels&select=<tx>
  U->>S: POST /api/channels/connect {selections}
  S->>S: recheck permission; reject account substitution; seal account token; seed capability evidence
```
\* PKCE is generated for every transaction but only SENT where the provider def declares support. The three initial providers' documented server-side flows use a confidential client secret and do not standardize PKCE for these products — we never emit `code_challenge` for them (`PROVIDERS[*].pkceNote`).

## Trust boundaries
- **Redirect URI** is derived from `APP_URL` only — never from a Host/forwarded-host header.
- **Provider/endpoint** come from the trusted registry; a callback can never choose the exchange endpoint. A code issued for provider A is never exchanged against B (`consumeTransaction` provider binding).
- **Decryption** happens only inside the vault, server-side. No route handler, UI, outbox event, attempt row or audit log ever receives plaintext credentials.
- **State** is stored only as a sha256 digest; the PKCE verifier is stored sealed.

## Credential lifecycle & refresh
Credential state (`provider_credentials.state`): `valid | expiring | expired | refresh_required | refreshing | needs_reauth | revoked | disconnected | unknown`. Unknown expiry ≠ non-expiring.

Refresh is provider-aware (`PROVIDERS[*].refresh`): `token_exchange` (Meta long-lived), `refresh_token`, `reauth` (LinkedIn member → reauthorize), `none`. Concurrency (AUTH-11): a refresh lease + a compare-and-swap on `cred_version` ensure a stale refresh is discarded (`STALE`), never forced over a newer token; a concurrent attempt gets `LOCKED`. Ambiguous or invalid-grant outcomes transition to `needs_reauth` — we never assume a possibly-rotated refresh token survived a lost response.

## Capability model (honest layering)
A capability is SUPPORTED only when all hold: provider API supports it · s2s2s adapter implements it · app is authorized · account is eligible · scope granted · credential usable · verified. Evidence states: `supported | unsupported | unknown | requires_permission | requires_app_review | requires_reauth | temporarily_unavailable`. Reauthorization/disconnection invalidate stale evidence; the worker refuses an operation whose required capability is not `supported` (for accounts that have registry evidence).

## Connection lifecycle (derived, no redundant column)
UI/`/api/channels` derive the connection state from `accounts.status` + capability evidence: `ACTIVE | CONNECTED_UNVERIFIED | NEEDS_REAUTH | DISCONNECTED | REVOKED | ACCESS_RESTRICTED`. `accounts.status` stays the single canonical field the worker gates on (`connected`).

## Worker credential access (Task O)
The engine never fetches arbitrary credentials by id. At the dispatch boundary it opens the pinned account's token through the vault (`openAccountToken`, handles v2 + legacy v1), checks the required capability, and preserves the Phase-04 fence. Expired/opaque/needs-reauth credentials block new dispatch; an auth error after a possible external effect keeps the ambiguous/`needs_reconcile` state (an auth failure never retroactively proves non-execution).

## Security limitations (honest)
- Granted scopes are not verified for Meta unless `/me/permissions` is fetched — capabilities stay UNKNOWN until verified.
- No live provider traffic has occurred; all contracts are verified against deterministic fakes. Real behavior is UNVERIFIED pending operator app setup.
- PKCE machinery exists and is tested, but none of the three initial providers' flows use it.
- Provider-specific `inspect`/reconcile and resumable uploads wired into real adapters are Phase 07–09; the durable journal foundation they need is in place now.
