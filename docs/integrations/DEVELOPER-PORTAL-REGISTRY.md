# Developer Portal Registry

Copy-paste-ready values for registering s2s2s applications at provider developer
portals. Only the three implemented providers have actionable entries; the rest are
listed for planning. Do not claim approved partnerships that do not exist.

> **Current verified live URL (2026-11-28):** `https://s2s2s.vercel.app` — this is the
> origin `APP_URL` points to and the one that serves today. The `s2s2s.mitterbergerlab.at`
> values below are the **intended** final URLs, pending external DNS at world4you
> (`docs/deployment/DOMAIN-AND-DNS.md`). Until the domain is live, substitute
> `https://s2s2s.vercel.app` in every row below when registering a provider app.

## Shared application facts

| Field | Value (intended) | Value (live today) |
|---|---|---|
| Product name | s2s2s (Signal to Signal to Signal) | same |
| Category | Social Media Automation Engine | same |
| Public website | `https://s2s2s.mitterbergerlab.at` | `https://s2s2s.vercel.app` |
| Privacy policy URL | `https://s2s2s.mitterbergerlab.at/privacy` | `https://s2s2s.vercel.app/privacy` |
| Terms of service URL | `https://s2s2s.mitterbergerlab.at/terms` | `https://s2s2s.vercel.app/terms` |
| Data deletion URL | `https://s2s2s.mitterbergerlab.at/data-deletion` | `https://s2s2s.vercel.app/data-deletion` |
| Support URL | `https://s2s2s.mitterbergerlab.at/support` | `https://s2s2s.vercel.app/support` |
| OAuth redirect URI (prod) | `https://s2s2s.mitterbergerlab.at/api/oauth/callback` | `https://s2s2s.vercel.app/api/oauth/callback` |
| OAuth redirect URI (local) | `http://localhost:3000/api/oauth/callback` | same |
| Operating status | Private / invitation-only | same |

> The legal/public pages are **DRAFT** until the operator identity and contact details
> are verified (see release blockers in `docs/deployment/RELEASE-CHECKLIST.md`). Portals
> that validate privacy-policy content may reject a page still marked draft.

## Applications to register

| Platform | Proposed app name | Products / permissions | Env vars |
|---|---|---|---|
| Meta | **S2S2S Social** (the name `S2S2S Meta` was rejected by Meta naming rules; do not retry it) — associate with Business Portfolio `1595407525103977` (Mitterberger:Lab) | Facebook Login for Business; Pages API (`pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`); Instagram API w/ Facebook Login (`instagram_basic`, `instagram_content_publish`) | `META_CLIENT_ID`, `META_CLIENT_SECRET` |
| LinkedIn | **S2S2S Personal** | Sign In w/ OpenID Connect; Share on LinkedIn (`openid`, `profile`, `w_member_social`) | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` |
| LinkedIn | **S2S2S Community** (future) | Community Management API (app review) — **not yet implemented** | — |
| Google Cloud | **S2S2S** (future) | YouTube Data API — not implemented | — |
| TikTok | **S2S2S** (future) | Manual handoff only; no Direct Post | — |
| X | **S2S2S** (future) | Commercial access — not implemented | — |
| Meta/Threads | **S2S2S Threads** (future) | Threads API — not implemented | — |
| Pinterest | **S2S2S** (future) | not implemented | — |
| Snapchat | **S2S2S** (future) | Public Profile API eligibility — access review | — |
| Bluesky | **S2S2S OAuth client** (future) | AT Protocol — not implemented | — |

## Description (reusable)

> s2s2s is a private, multi-workspace social media automation engine. It connects
> authorized social accounts via official OAuth, prepares and validates channel-specific
> content, routes it through human approval, and publishes on a schedule with delivery
> receipts and recovery. Credentials are encrypted and server-only. Publishing is
> disabled by default and enabled per-deployment only after provider authorization.

## Per-provider approval notes

- **Meta:** `pages_manage_posts`, `instagram_content_publish`, `business_management`
  require App Review with a screencast of the connect→approve→publish flow, a working
  privacy policy URL and a data-deletion URL/callback. Start in Development mode with
  test users/Pages.
- **LinkedIn:** request "Sign In with LinkedIn using OpenID Connect" and "Share on
  LinkedIn". Organization posting is a separate, later app ("S2S2S Community").
- **TikTok:** do not request Direct Post for a private utility; document manual handoff.
