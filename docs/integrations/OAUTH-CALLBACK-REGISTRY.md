# OAuth Callback Registry

Authoritative list of OAuth redirect/callback URLs and scopes for configuring
developer portals. Generated from the implemented code, not aspirational.

**Sources of truth:**
- Callback derivation: `lib/server/registry.ts` → `callbackUri()` (`{APP_URL}/api/oauth/callback`)
- Authorization URLs + scopes: `lib/server/registry.ts` → `buildAuthUrl()`
- Provider definitions + status: `lib/shared/providers.ts` → `PROVIDERS`
- Callback handler: `app/api/oauth/callback/route.ts`; start: `app/api/oauth/start/route.ts`

## The single callback URL

There is **one** callback route for every provider. The provider is carried in the
durable, single-use authorization transaction (state digest bound to user + session +
provider + client config), **not** in the callback URL. The redirect URI is derived
from `APP_URL` only (never a Host/forwarded header), so it cannot be spoofed.

| Environment | Exact callback URL to register |
|---|---|
| Local dev | `http://localhost:3000/api/oauth/callback` |
| **Production (canonical)** | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` |

**Canonical origin:** production `APP_URL` is `https://s2s2s.mitterbergerlab.at`, so the
code-derived callback is the custom-domain one above — register **that** in the provider
portals. The old `s2s2s.vercel.app` deployment alias **redirects** to the canonical
origin (`next.config.ts`) and must **not** be registered as an OAuth redirect: the
redirect URI must match `APP_URL` exactly, and a 30x alias hop would break the exchange.

Register this **exact** string at each provider portal (both local and production, if
the portal allows multiple redirect URIs). `APP_URL` must equal the public origin.

Authorization is **initiated** from (authenticated, `channels.manage`):
`/api/oauth/start?provider=<id>&workspaceId=<uuid>`

## Implemented providers

### Meta — Facebook Pages + Instagram (one Meta app)

Facebook and Instagram authorize through the **same** Meta app and the same callback.

- **Auth strategy:** `meta_facebook_login` (confidential client; no PKCE — protected by
  `state` + exact redirect + client secret)
- **Authorization endpoint:** `https://www.facebook.com/{META_GRAPH_VERSION}/dialog/oauth`
  (default `v27.0`), scopes comma-separated
- **Env vars:** `META_CLIENT_ID`, `META_CLIENT_SECRET`, `META_GRAPH_VERSION`
- **Callback:** the single callback URL above

| Provider (`provider=`) | Requested scopes | Required Meta products | Account type |
|---|---|---|---|
| `facebook` | `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management` | Facebook Login for Business + Pages API | `facebook_page` |
| `instagram` | `instagram_basic`, `instagram_content_publish`, `pages_show_list` | Instagram API with Facebook Login (Instagram Graph) | `instagram_professional` |

Requested scopes ≠ granted scopes. `pages_manage_posts`, `instagram_content_publish`
and `business_management` require Meta **App Review** before non-test use.

### LinkedIn — two DISTINCT app identities

S2S2S supports **two separate LinkedIn apps**. Each resolves ONLY its own credential
pair (`lib/server/registry.ts` → `providerConfig`), and the OAuth transaction binds
`client_config_id` (namespaced `linkedin:<id>` vs `linkedin_community:<id>`), so a code
issued for one app can **never** be exchanged with the other's secret.

- **Auth strategy (both):** `linkedin_oidc` (confidential client secret; no PKCE in the
  documented 3-legged flow for this product)
- **Authorization endpoint (both):** `https://www.linkedin.com/oauth/v2/authorization`,
  scopes space-separated
- **Version header (shared):** `LINKEDIN_VERSION` (format `YYYYMM`, default `202609`)
- **Callback (both):** the single callback URL above — each app registers it on its own portal.

| Provider (`provider=`) | App | Env vars (client id / secret) | Requested scopes | `implState` | Account type |
|---|---|---|---|---|---|
| `linkedin` | **S2S2S Personal** | `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` | `openid`, `profile`, `w_member_social` | `AVAILABLE` | `linkedin_member` |
| `linkedin_community` | **S2S2S Community** | `LINKEDIN_COMMUNITY_CLIENT_ID` / `LINKEDIN_COMMUNITY_CLIENT_SECRET` | `openid`, `profile`, `r_organization_social`, `w_organization_social`, `rw_organization_admin` | `ACCESS_REVIEW_REQUIRED` | `linkedin_organization` |

**Community is approval-gated and INERT.** `startAuthorization()` refuses any provider
whose `implState !== 'AVAILABLE'`, so `linkedin_community` cannot initiate OAuth even once
its credentials are set — until LinkedIn grants Community Management access and its
`implState` is flipped to `AVAILABLE`. Member (Personal) access does **not** imply
organization posting. Destination access is verified through OAuth grants + authorized
organization roles — never assumed from the developer app's associated Page. Programmatic
refresh tokens are used only if LinkedIn actually grants them to the app.

#### Exact callback URLs to register (§11)

All four are the same single route per environment; register the matching one on **each**
app's portal:

| # | App | Environment | Exact redirect URI |
|---|---|---|---|
| 1 | S2S2S Personal | Local | `http://localhost:3000/api/oauth/callback` |
| 2 | S2S2S Personal | Production | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` |
| 3 | S2S2S Community | Local | `http://localhost:3000/api/oauth/callback` |
| 4 | S2S2S Community | Production | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` |

## Not implemented (no callback to register yet)

These are modeled honestly in `lib/shared/providers.ts` and consume **no** environment
variables today. Do not register callbacks expecting them to work.

| Provider | `implState` | Why it is not live |
|---|---|---|
| `threads` | `NOT_IMPLEMENTED` | Threads API, authorization and publishing not built |
| `youtube` | `NOT_IMPLEMENTED` | YouTube Data API upload/quota not built |
| `pinterest` | `NOT_IMPLEMENTED` | Pinterest API not built |
| `x` | `NOT_IMPLEMENTED` | X API (commercial access) not built |
| `tiktok` | `MANUAL_HANDOFF` | Direct Post API eligibility unavailable to a private utility; compliant manual handoff only |
| `snapchat` | `ACCESS_REVIEW_REQUIRED` | Conditional on Public Profile API eligibility |

**Bluesky** is listed in the deployment brief but is **not present** in the provider
registry — there is no adapter, strategy or callback. It would be new work (AT Protocol
OAuth / app-password client).

## Pre-registration checklist

1. Set `APP_URL` for the target environment (prod = `https://s2s2s.mitterbergerlab.at`).
2. Register the exact callback URL above at each portal.
3. Paste `META_CLIENT_ID`/`META_CLIENT_SECRET` and/or the LinkedIn Personal
   (`LINKEDIN_CLIENT_ID`/`LINKEDIN_CLIENT_SECRET`) and Community
   (`LINKEDIN_COMMUNITY_CLIENT_ID`/`LINKEDIN_COMMUNITY_CLIENT_SECRET`) pairs — each app's own.
4. Keep `PUBLISHING_ENABLED` unset until a provider is authorized and verified.
