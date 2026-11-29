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

### Meta — Instagram (Unified Login) + Facebook Pages (one Meta app: S2S2S Social, App ID `1701553311469504`)

Both authorize through the **same** Meta app and the same callback, built on **Facebook
Login for Business / Instagram API with Unified Login**. See
`docs/decisions/ADR-0001-meta-unified-login.md`.

- **Auth strategy:** `meta_unified_login` (confidential client; no PKCE — protected by
  `state` + exact redirect + client secret + the `config_id`)
- **Authorization endpoint:** `https://www.facebook.com/{META_GRAPH_VERSION}/dialog/oauth`
  (default `v27.0`). The URL carries **`config_id` (the Login Configuration ID) and
  `response_type=code` — NOT `scope`** (Meta: "config_id has replaced scope, which should
  not be used"). Permissions + assets live in the configuration.
- **Token:** the code exchanges for a **Business Integration System User Access Token
  (BISU / "System-user access token / SUAT")** — not a user token. Exchange is
  `GET graph.facebook.com/{v}/oauth/access_token?client_id&client_secret&code` (no
  `fb_exchange_token`, no `redirect_uri`). `/me` is the system user; IG accounts via
  `/me/assigned_instagram_accounts`, Pages via `/me/assigned_pages`.
- **Separate configurations per use case** (the dashboard produced one each): the
  `facebook` provider uses `META_FACEBOOK_CONFIG_ID`, the `instagram` provider uses
  `META_INSTAGRAM_CONFIG_ID`. Each flow requests ONLY its own config.
- **Env vars:** `META_CLIENT_ID`, `META_CLIENT_SECRET`, `META_GRAPH_VERSION`,
  `META_FACEBOOK_CONFIG_ID`, `META_INSTAGRAM_CONFIG_ID`
- **Callback:** the single callback URL above. **Must be registered under each
  configuration's Redirect URL in the dashboard — currently `oauth_redirect_uris` is
  unset (verified via MCP), so this is an outstanding manual action.**

| Provider (`provider=`) | Configuration permissions (not sent as `scope`) | Config env var | Account type |
|---|---|---|---|
| `facebook` | `public_profile`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management` | `META_FACEBOOK_CONFIG_ID` | `facebook_page` |
| `instagram` | `public_profile`, `instagram_basic`, `instagram_content_publish` | `META_INSTAGRAM_CONFIG_ID` | `instagram_professional` |

Verified scope identifiers (official Unified Login permissions doc): the plain
`instagram_basic` / `instagram_content_publish` — **not** the `instagram_business_*`
variants (those are the Instagram-Login setup) and **not** the non-existent
`instagram_content_publishing`. Configuration permissions ≠ granted access: Standard
Access tests with app-role users; connecting others needs **Advanced Access (App Review)**
and **Live mode**.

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

These are modeled honestly in `lib/shared/providers.ts`. Except Threads (below) they
consume **no** environment variables today. Do not register callbacks expecting them to work.

**Threads** is represented as an **independent OAuth strategy** (`threads_oauth`): its OWN
app credentials (`THREADS_CLIENT_ID` / `THREADS_CLIENT_SECRET`) and OWN host
(`threads.net` / `graph.threads.net`) — never the Meta Graph credentials. It is gated
`ACCESS_REVIEW_REQUIRED` (no Threads accounts exist yet; Threads API review pending), so
`startAuthorization()` refuses it even once credentials are set. No adapter yet; no
callback to register until it is activated. Scopes when activated: `threads_basic`,
`threads_content_publish`.

| Provider | `implState` | Why it is not live |
|---|---|---|
| `threads` | `ACCESS_REVIEW_REQUIRED` | Independent `threads_oauth` strategy wired but inert: no accounts yet, Threads API review pending, no adapter |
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
2. Register the exact callback URL above at each portal. **For Meta, the redirect URL is
   set inside each Unified Login / Facebook Login for Business configuration's "Redirect
   URL" field** (App Dashboard → Use cases → Customize → API setup with Unified login).
3. Paste `META_CLIENT_ID`/`META_CLIENT_SECRET` + the two Login Configuration IDs
   (`META_FACEBOOK_CONFIG_ID`, `META_INSTAGRAM_CONFIG_ID`) and/or the LinkedIn Personal
   (`LINKEDIN_CLIENT_ID`/`LINKEDIN_CLIENT_SECRET`) and Community
   (`LINKEDIN_COMMUNITY_CLIENT_ID`/`LINKEDIN_COMMUNITY_CLIENT_SECRET`) pairs — each app's own.
4. Request **Advanced Access** (App Review) for the configuration's permissions and set the
   app to **Live mode** before connecting accounts without an app role.
5. Keep `PUBLISHING_ENABLED` unset until a provider is authorized and verified.
