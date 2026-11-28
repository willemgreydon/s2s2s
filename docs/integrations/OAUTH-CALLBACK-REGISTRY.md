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
| **Production (LIVE now, 2026-11-28)** | `https://s2s2s.vercel.app/api/oauth/callback` |
| Production (intended, pending DNS) | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` |

**Current reality:** production `APP_URL` is set to `https://s2s2s.vercel.app`, so the
live, code-derived callback is the `vercel.app` one above. Register **that** string in
provider portals today. When the custom domain `s2s2s.mitterbergerlab.at` is verified
(external DNS at world4you — see `docs/deployment/DOMAIN-AND-DNS.md`), update `APP_URL`
to it and re-register the callback; providers that lock a single redirect URI will need
the registration changed, so prefer registering the final domain only once it is live.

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

### LinkedIn (member posting — one LinkedIn app)

- **Auth strategy:** `linkedin_oidc` (confidential client secret; no PKCE in the
  documented 3-legged flow for this product)
- **Authorization endpoint:** `https://www.linkedin.com/oauth/v2/authorization`,
  scopes space-separated
- **Env vars:** `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_VERSION`
  (format `YYYYMM`, default `202609`)
- **Callback:** the single callback URL above

| Provider (`provider=`) | Requested scopes | Required products | Account type |
|---|---|---|---|
| `linkedin` | `openid`, `profile`, `w_member_social` | Sign In with LinkedIn using OpenID Connect + Share on LinkedIn | `linkedin_member` |

**Organization / Community posting is NOT implemented.** It requires the LinkedIn
Community Management API and separate app review and would be a **second** LinkedIn app
(proposed "S2S2S Community"). Member access does not imply it. Programmatic refresh
tokens are used only if LinkedIn actually grants them to the app.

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
3. Paste `META_CLIENT_ID`/`META_CLIENT_SECRET` and/or `LINKEDIN_CLIENT_ID`/`LINKEDIN_CLIENT_SECRET`.
4. Keep `PUBLISHING_ENABLED` unset until a provider is authorized and verified.
