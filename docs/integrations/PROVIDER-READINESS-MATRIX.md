# Provider Readiness Matrix

Capability-based readiness for all planned social platforms. Reflects **actual
implementation**, configured credentials and external approval status — distinct from
"deployed". Source: `lib/shared/providers.ts`, `lib/server/registry.ts`, and
`docs/implementation/STATE.md` (Phase 05/06). **Zero live provider traffic has ever
occurred.**

## Status vocabulary

| Status | Meaning |
|---|---|
| `NOT_CONFIGURED` | No client credentials configured in the environment |
| `CREDENTIALS_CONFIGURED` | App client ID/secret present; not yet approved/authorized |
| `APPROVAL_REQUIRED` | Blocked on the provider's app review |
| `AUTHORIZATION_REQUIRED` | Needs a workspace user to complete OAuth + account selection |
| `CONNECTED` | An account is authorized in a workspace |
| `TESTED` | A real post was confirmed via provider receipt in a controlled test |
| `PRODUCTION_READY` | Approved, connected, tested, and `PUBLISHING_ENABLED=true` |
| `MANUAL_PUBLISHING_ONLY` | API disallows programmatic posting; export for manual use |

## Matrix

| Platform | Adapter implemented | Credentials | External approval | Authorization | Live-publish tested | Overall |
|---|---|---|---|---|---|---|
| Facebook Pages | ✅ yes | ❌ none | ⏳ Meta App Review | ⏳ none | ❌ no | `NOT_CONFIGURED` → needs creds + `APPROVAL_REQUIRED` |
| Instagram (Professional) | ✅ yes | ❌ none (shares Meta app) | ⏳ Meta App Review | ⏳ none | ❌ no | `NOT_CONFIGURED` → `APPROVAL_REQUIRED` |
| LinkedIn (member) | ✅ yes | ❌ none | ⏳ LinkedIn products | ⏳ none | ❌ no | `NOT_CONFIGURED` |
| LinkedIn (organization/Community) | ❌ no | — | Community Management API review | — | ❌ no | `NOT_IMPLEMENTED` |
| Threads | ❌ no | — | — | — | ❌ no | `NOT_IMPLEMENTED` |
| YouTube / Shorts | ❌ no | — | — | — | ❌ no | `NOT_IMPLEMENTED` |
| TikTok | ❌ no | — | Direct Post API ineligible for private utility | — | ❌ no | `MANUAL_PUBLISHING_ONLY` |
| X | ❌ no | — | Commercial access | — | ❌ no | `NOT_IMPLEMENTED` |
| Pinterest | ❌ no | — | — | — | ❌ no | `NOT_IMPLEMENTED` |
| Snapchat | ❌ no | — | Public Profile API eligibility | — | ❌ no | `ACCESS_REVIEW_REQUIRED` |
| Bluesky | ❌ no (absent from registry) | — | — | — | ❌ no | `NOT_IMPLEMENTED` |

## What is genuinely close

Only **Facebook Pages, Instagram and LinkedIn member** have working publishing adapters
and a complete authorization + encrypted-credential + durable-execution path. For any of
them to publish, in order: register the app → configure credentials → obtain provider
approval for the publishing scopes → a workspace user authorizes and selects an account →
verified capability evidence is recorded → set `PUBLISHING_ENABLED=true`.

The engine refuses to publish for an account without recorded capability evidence, and
never marks a post `published` without a provider receipt.
