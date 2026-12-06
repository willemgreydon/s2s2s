# Provider Activation Runbooks

**Version:** M06.05.2 — 2026-12-06  
**Prerequisites:** Gate B passed (vault implementation). Gate C owner actions required before first live connection.  
**Callback URI (fixed):** `https://s2s2s.mitterbergerlab.at/api/oauth/callback`  
**Local dev callback:** `http://localhost:3000/api/oauth/callback`

> These runbooks document what an operator must do. The implementation is complete; the
> actions below are external to the codebase. Verify provider documentation before
> acting — provider consoles evolve independently of this file.

---

## Meta — Facebook Pages

### Developer app prerequisites
1. Create a Meta developer app at developers.facebook.com (Business type or standard app with business use case).
2. Add the **Facebook Login for Business** product (not the classic "Facebook Login" — the Business variant is required for BISU/SUAT tokens and Pages assets).
3. Under Facebook Login for Business → Settings, create a **Login Configuration** (`config_id`) for Facebook Pages:
   - Type: **Pages** (`PAGES_API`)
   - Required permissions to include in the configuration: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`, `public_profile`
   - Exact redirect URI: `https://s2s2s.mitterbergerlab.at/api/oauth/callback`
4. Set `META_FACEBOOK_CONFIG_ID` env var to this configuration's numeric ID.

### App review and approval requirements
- **Development mode:** Only app admins, developers, and testers (by Meta role) can authorize. No App Review required.
- **Production mode (public use):** `pages_manage_posts` and `business_management` require **App Review** and **Business Verification**. Required before any non-role user can connect.
- Do not assume App Review approval — Meta decides the outcome.

### App-role and test-user restrictions
- In development mode, only users assigned a role (Admin, Developer, Tester) in the app can authorize.
- Pages must be shared as business assets in a **Business Portfolio** associated with the app before they appear via `/me/assigned_pages`.
- Test Pages created in the Business Manager sandbox are visible in development mode.

### Required environment variables
| Variable | Description |
|----------|-------------|
| `META_CLIENT_ID` | App ID from developers.facebook.com |
| `META_CLIENT_SECRET` | App Secret (server-only; never logged) |
| `META_FACEBOOK_CONFIG_ID` | Login Configuration ID for Facebook Pages flow |
| `META_GRAPH_VERSION` | Optional; defaults to `v27.0`. Format: `vNN.N` |

### Authorization verification procedure
After connecting:
1. The UI dashboard should show discovered Pages under Channels.
2. Verify at least one Page appears (empty discovery = Page not assigned to the BISU or scope missing).
3. **Granted-scope verification (Phase 07 owner action):** call with the BISU token:
   ```
   GET https://graph.facebook.com/v27.0/me?fields=permissions&access_token={bisu_token}
   ```
   Confirm all five permissions appear with `status: "granted"`:
   `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`, `public_profile`.
   A permission with `status: "declined"` requires reconnection with the corrected login configuration.
4. **Page capability check (Phase 07 owner action):** call:
   ```
   GET https://graph.facebook.com/v27.0/me/assigned_pages?fields=id,name,can_post&access_token={bisu_token}
   ```
   Confirm `can_post: true` for at least one Page. If `can_post` is false, the Page role or Business Portfolio asset assignment is missing.
5. Phase 07 implementation will automate steps 3–4 and populate `provider_capabilities` from the response before recording the account as `connected`.

### Token expiration and revocation behavior
- BISU/SUAT tokens issued under Facebook Login for Business do not expire by default under the **never-expire** configuration (verify in your app settings).
- If the token is stopped or the system user is removed, reconnection is required (`needs_reauth` state).
- Token revocation path: app settings → Business Integrations → remove the app.
- s2s2s has no server-side deauth callback yet (Phase 07); revocation detected at next credential use.

### Connection removal procedure
1. User clicks "Disconnect" in the Channels UI.
2. `accounts.status` set to `disconnected`; token is tombstoned in the vault.
3. Revoke on the Meta side: Business Manager → System Users → remove the app's system user access.

### Publishing restrictions
- `PUBLISHING_ENABLED=true` required AND the account must have `accounts.status = 'connected'`.
- The Page must have granted `pages_manage_posts` capability (verified via capability gate).
- Dev-mode apps cannot post to Pages owned by non-role users.

### Outstanding external dependencies
- App Review for `pages_manage_posts` and `business_management` before public use.
- Phase 07: implement granted-scope verification via Graph API after BISU token exchange.

---

## Meta — Instagram (Professional)

### Developer app prerequisites
1. Same Meta app as Facebook (single app identity; separate Login Configuration).
2. Create a second **Login Configuration** (`config_id`) for Instagram:
   - Type: **Instagram** (`INSTAGRAM_API_WITH_UNIFIED_LOGIN`)
   - Required permissions: `instagram_basic`, `instagram_content_publish`, `public_profile`
   - Exact redirect URI: `https://s2s2s.mitterbergerlab.at/api/oauth/callback`
3. Set `META_INSTAGRAM_CONFIG_ID` env var to this configuration's numeric ID.

### App review and approval requirements
- **Development mode:** Only app-role users with Professional IG accounts can authorize.
- **Production mode:** `instagram_content_publish` requires App Review. IG accounts must be **Professional (Business or Creator)** type.
- Personal Instagram accounts are not supported by the Instagram API with Unified Login.

### App-role and test-user restrictions
- The Instagram account must be a Professional account shared as a business asset in the Business Portfolio.
- In development mode, the IG account owner must have an app role.
- Accounts are discovered via `/me/assigned_instagram_accounts` — the account must be shared with the BISU.
- Facebook Page is **not required** for Instagram API with Unified Login (unlike older Meta integrations).

### Required environment variables
| Variable | Description |
|----------|-------------|
| `META_CLIENT_ID` | Same App ID as Facebook (one app, two Login Configurations) |
| `META_CLIENT_SECRET` | Same App Secret |
| `META_INSTAGRAM_CONFIG_ID` | Login Configuration ID for Instagram flow |
| `PUBLIC_MEDIA_BASE_URL` | Public HTTPS base URL for media delivery (required for Instagram image publishing) |

### Authorization verification procedure
After connecting:
1. Verify at least one Professional IG account appears under Channels.
2. Empty discovery = account not shared as a business asset, or not Professional type.
3. Phase 07: verify `instagram_content_publish` in granted permissions before first publish.

### Token expiration and revocation behavior
- Same as Facebook (BISU token, no default expiry under Business Login configuration).
- Revocation on the IG account side removes the app integration automatically.

### Connection removal procedure
- Same as Facebook; also: Instagram account Settings → Apps and Websites → remove.

### Publishing restrictions
- `PUBLIC_MEDIA_BASE_URL` must be a reachable HTTPS URL — Meta fetches the image from this URL.
- Image must be a supported format (JPEG/PNG) within Instagram's size limits.
- `PUBLISHING_ENABLED=true` required; IG Professional account with `instagram_content_publish` capability.

### Outstanding external dependencies
- App Review for `instagram_content_publish` before public use.
- Phase 07: granted-scope verification via Graph API.
- `PUBLIC_MEDIA_BASE_URL` must resolve in production before IG publish can be tested.

---

## LinkedIn Personal

### Developer app prerequisites
1. Create a LinkedIn app at developer.linkedin.com, associated with a Company Page.
2. Under Auth → Authorized redirect URLs, add:
   - `https://s2s2s.mitterbergerlab.at/api/oauth/callback`
   - `http://localhost:3000/api/oauth/callback` (dev only)
3. Under Products, request access to **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**.
4. `Share on LinkedIn` grants `w_member_social`. `Sign In with LinkedIn using OpenID Connect` grants `openid profile email`.

### App review and approval requirements
- **Share on LinkedIn** (grants `w_member_social`): typically auto-approved for verified apps. No formal App Review process, but LinkedIn may review usage.
- **Community Management API** (for organization posting) requires separate approval — handled by the LinkedIn Community runbook below.

### App-role and test-user restrictions
- LinkedIn apps in development are not restricted to test users in the same way as Meta apps. Any LinkedIn member with the OAuth URL can authorize.
- The app must have `w_member_social` in its approved products.

### Required environment variables
| Variable | Description |
|----------|-------------|
| `LINKEDIN_CLIENT_ID` | Client ID from developer.linkedin.com |
| `LINKEDIN_CLIENT_SECRET` | Client Secret (server-only) |
| `LINKEDIN_VERSION` | Optional; defaults to `202609`. Format: `YYYYMM` |

### Authorization verification procedure
After connecting:
1. The LinkedIn member account appears under Channels.
2. `scope_verified = true` is set — s2s2s enforces that `openid`, `profile`, and `w_member_social` are all present in the token response (M06.05.2 scope enforcement). Missing scope → `insufficient_scope` error; connection rejected.
3. Verify by checking the token's granted scopes in the LinkedIn developer dashboard or by inspecting `provider_credentials.granted_scopes`.

### Token expiration and revocation behavior
- LinkedIn access tokens expire (typically 60 days). `access_expires_at` tracked.
- `deriveCredentialState()` returns `expiring`/`expired` as the deadline approaches.
- Refresh tokens are issued only if the app was specifically granted that capability; `refresh: 'reauth'` in the provider definition means reconnection is required on expiry.
- Revocation: LinkedIn account → Settings → Data Privacy → Other applications → remove.

### Connection removal procedure
1. User clicks "Disconnect" in the UI.
2. `accounts.status` set to `disconnected`.
3. Optionally revoke on LinkedIn side (above).

### Publishing restrictions
- `w_member_social` is required (enforced via scope check at connect time).
- Member posts only (personal profile). Organization posts require the Community Management API app.
- `PUBLISHING_ENABLED=true` required.

### Outstanding external dependencies
- Confirm `Share on LinkedIn` product is approved and active on the app.
- Phase 07: implement token refresh if LinkedIn grants the refresh token capability to the app.

---

## LinkedIn Community / Organization

### Developer app prerequisites
1. Create a **separate** LinkedIn app (the "S2S2S Community" app — a distinct app identity from the Personal app).
2. Associate it with a Company Page.
3. Add redirect URIs (same as Personal app).
4. Request access to the **Community Management API** product.

### App review and approval requirements
- **Community Management API** requires explicit approval from LinkedIn. This is not auto-approved.
- Required scopes: `r_organization_social`, `w_organization_social`, `rw_organization_admin`.
- LinkedIn may request business verification, use-case description, and compliance review.
- **`implState: ACCESS_REVIEW_REQUIRED`** in the codebase — `startAuthorization()` refuses this provider until approval is confirmed and `implState` is changed to `AVAILABLE`.

### Upgrade path once approved
1. Change `implState` from `'ACCESS_REVIEW_REQUIRED'` to `'AVAILABLE'` in `lib/shared/providers.ts` for the `linkedin_community` provider.
2. Set `LINKEDIN_COMMUNITY_CLIENT_ID` and `LINKEDIN_COMMUNITY_CLIENT_SECRET` env vars.
3. Test authorization flow in development with a test organization.

### Required environment variables
| Variable | Description |
|----------|-------------|
| `LINKEDIN_COMMUNITY_CLIENT_ID` | Client ID for the separate "S2S2S Community" app |
| `LINKEDIN_COMMUNITY_CLIENT_SECRET` | Client Secret (server-only; never shared with Personal app) |

### Authorization verification procedure
- Not currently executable — `implState: ACCESS_REVIEW_REQUIRED` blocks authorization.
- Once approved: same as Personal, plus verify `r_organization_social` and `w_organization_social` in granted scopes; check organization role (admin/author required for posting).

### Token expiration and revocation behavior
- Same as LinkedIn Personal (60-day tokens, `refresh: 'reauth'`).

### Outstanding external dependencies
- LinkedIn Community Management API approval (operator action — submit to LinkedIn).
- No publish adapter implemented yet (`publishAdapter: false` in the registry).
- Phase 07+: implement the organization publish adapter and add the capability.
