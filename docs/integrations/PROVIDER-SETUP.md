# Provider Developer App Setup (operator guide)

Concrete actions a human operator must take to authorize real social accounts.
**s2s2s performs no real OAuth, token exchange or publishing in this phase** —
this guide documents the external prerequisites that remain tracked blockers.
Verify each provider's current official docs before acting; where this guide
and the provider's console disagree, the provider is authoritative.

Production domain: `https://s2s2s.mitterbergerlab.at`
Callback (single, trusted, derived from `APP_URL`): `https://s2s2s.mitterbergerlab.at/api/oauth/callback`
Local dev callback: `http://localhost:3000/api/oauth/callback`

> The callback path is fixed by the implementation (`lib/server/registry.ts#callbackUri`). Register exactly this URL; the mix-up defense relies on exact matching + the durable provider binding.

## Facebook & Instagram (Meta)
Both run through one Meta app (Facebook Login); Instagram professional accounts
are discovered through the Pages grant.
1. Create a Meta app (Business type) at developers.facebook.com.
2. Add **Facebook Login** and configure **Valid OAuth Redirect URIs** = the callback URLs above.
3. Products/permissions requested by s2s2s: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`, `instagram_basic`, `instagram_content_publish`.
4. App Review: `pages_manage_posts`, `instagram_content_publish` and business-management scopes require App Review + Business Verification before non-role users. In development mode, only app admins/developers/testers can authorize.
5. Instagram eligibility: the IG account must be **Professional (Business/Creator)** and linked to an authorized Page. Personal IG accounts are not supported by the API.
6. Provide the app's Privacy Policy URL and Data Deletion callback/instructions (Meta requirement).
7. Env: `META_CLIENT_ID`, `META_CLIENT_SECRET`, optional `META_GRAPH_VERSION` (default `v27.0`, format `vNN.N`), `PUBLIC_MEDIA_BASE_URL` (public HTTPS, required before Instagram image publishing).

Do not assume approval outcomes — App Review results are decided by Meta.

## LinkedIn
1. Create a LinkedIn app associated with a Company Page at developer.linkedin.com.
2. Auth → **Authorized redirect URLs** = the callback URLs above.
3. Products: **Sign In with LinkedIn using OpenID Connect** (identity) and **Share on LinkedIn** (`w_member_social`, member posting). Organization posting needs the **Community Management API** product + app review — member access does NOT imply organization access.
4. Scopes requested: `openid`, `profile`, `w_member_social`.
5. Refresh tokens: programmatic refresh tokens are issued only to apps actually granted them. s2s2s treats LinkedIn member refresh as **reauthorization** and never invents a refresh token when none is returned.
6. Env: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, optional `LINKEDIN_VERSION` (default `202609`, format `YYYYMM`).

## Future / restricted providers
- **TikTok** — Direct Post API eligibility is not available to private/internal utilities; use compliant manual handoff. No browser automation.
- **Snapchat** — conditional on Public Profile API eligibility and permissions.
- **Threads / YouTube / Pinterest / X** — represented in the registry as `NOT_IMPLEMENTED`; no OAuth flow is shipped.

## Environment configuration (placeholders only — never commit real secrets)
```bash
# Core (required)
DATABASE_URL=postgres://user:pass@host:5432/s2s2s
APP_URL=https://s2s2s.mitterbergerlab.at
ENCRYPTION_KEY=<64 hex chars = 32 bytes>            # active credential key
# Key rotation (optional)
ENCRYPTION_KEY_ID=k1                                 # active key id
ENCRYPTION_KEYS_PREVIOUS={"k0":"<64 hex>"}           # historical keys for decryption
# Publishing kill-switch (fail-closed; must be exactly "true" to post)
PUBLISHING_ENABLED=false
# Meta
META_CLIENT_ID=<app id>
META_CLIENT_SECRET=<app secret>
META_GRAPH_VERSION=v27.0
PUBLIC_MEDIA_BASE_URL=https://s2s2s.mitterbergerlab.at
# LinkedIn
LINKEDIN_CLIENT_ID=<client id>
LINKEDIN_CLIENT_SECRET=<client secret>
LINKEDIN_VERSION=202609
# Production hardening
SESSION_COOKIE_SECURE=true
```

## Human authorization checklist (tracked blockers)
- [ ] Meta app created, Facebook Login configured, callback URLs registered.
- [ ] Meta App Review + Business Verification for posting scopes.
- [ ] IG professional accounts linked to authorized Pages.
- [ ] Meta privacy policy + data-deletion configured.
- [ ] LinkedIn app created, redirect URLs registered, Share + (if needed) Community Management products approved.
- [ ] Real `ENCRYPTION_KEY` generated and backed up in a secrets manager (separate from DB backups).
- [ ] Provider client credentials set in the server environment (never committed).
- [ ] `PUBLISHING_ENABLED=true` only after real-provider verification is signed off.

Creating developer accounts, initiating OAuth, and publishing content are
explicitly out of scope for this execution.
