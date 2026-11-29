# ADR-0001 — Meta authorization uses Instagram API with Unified Login (BISU/SUAT)

- **Status:** Accepted (2026-11-29)
- **Context phase:** Phase 07 (Meta integration), branch `experience-upgrade`
- **App:** S2S2S Social, Meta App ID `1701553311469504`, Business Portfolio `1595407525103977`

## Context

The verified S2S2S Social app's Instagram dashboard states that "API setup with Instagram
Login is not available for newer apps" and the app instead uses **API configuration with
Unified Login**. The previous code (Phase 05) modeled Meta as the legacy *Instagram API
with Facebook Login* flow: a user access token obtained with a `scope` list, long-lived
via `fb_exchange_token`, with Pages + nested `instagram_business_account` discovered via
`/me/accounts`.

Verified against official docs (Meta Social Technologies MCP + developers.facebook.com)
and the live app configuration (MCP `devtools_app*`):

- Unified Login is **built on Facebook Login for Business**. The authorization URL carries
  **`config_id` (a Login Configuration ID) and `response_type=code`, not `scope`** — Meta:
  "config_id has replaced scope (which should not be used)".
- The code exchanges (`client_id`+`client_secret`+`code`, **no** `fb_exchange_token`, **no**
  `redirect_uri`) for a **Business Integration System User Access Token (BISU)**, shown in
  the dashboard as **System-user access token (SUAT)**. It belongs to the client's business
  portfolio, not the person who logged in.
- With a BISU, `/me` is the system user; Instagram accounts are discovered via
  `/me/assigned_instagram_accounts`, Pages via the system-user `/me/assigned_pages` edge.
- Correct scope identifiers are the plain `instagram_basic` / `instagram_content_publish`
  — **not** `instagram_business_*` (the Instagram-Login variants) and **not** the
  non-existent `instagram_content_publishing`.
- The live app has **two separate configurations** (one per use case): Facebook Login for
  Business (Pages) and Instagram Unified Login.

## Decision

1. Represent Unified Login as a **distinct auth strategy** `meta_unified_login` (was
   `meta_facebook_login`), covering both the `facebook` and `instagram` providers of the
   single app.
2. Build the authorization URL with **`config_id` + `response_type=code`, never `scope`**.
   Each provider resolves its **own** config_id: `facebook` → `META_FACEBOOK_CONFIG_ID`,
   `instagram` → `META_INSTAGRAM_CONFIG_ID`. `config_id` is part of "configured" — the Meta
   provider is `CONFIGURATION_REQUIRED` without it.
3. Rewrite the Meta exchanger for the BISU flow: exchange without `fb_exchange_token`;
   subject = system user from `/me`; discover IG via `/me/assigned_instagram_accounts` and
   Pages via `/me/assigned_pages`; the one BISU is each discovered asset's token.
4. **Token lifecycle:** `refresh = 'reauth'` for Meta providers (was `token_exchange`). A
   BISU's expiration is governed by its configuration (operator chose "Never"), **not** a
   user-token TTL, and is managed/refreshed only via the Business Integration SUAT Token
   Management API — **not implemented** here, so a stopped token means reauthorize. "Never"
   is not a guarantee: a token also stops if the app is removed from the portfolio or the
   IG account moves.
5. Represent **Threads** as an **independent** strategy `threads_oauth` with its own
   credentials (`THREADS_CLIENT_ID`/`THREADS_CLIENT_SECRET`) and host, gated
   `ACCESS_REVIEW_REQUIRED` (inert) — no Threads accounts or adapter yet.

## Consequences

- **No speculative token exchange** is implemented: every network call maps to a documented
  endpoint. `grantedScopes` stays `[]` (requested ≠ granted; not verified at exchange).
- The credential **refresh-rotation engine** (`lib/server/credentials.ts`) is retained but
  **no shipping provider uses it** anymore (all are `reauth`/`none`). Engine mechanics stay
  covered via a synthetic test provider; revisit when the BISU Management API is implemented.
- Publishing adapters are **unchanged**: they already post against `provider_account_id`
  (Page/IG id) with `ctx.token`, which a BISU satisfies.
- **Outstanding manual actions** (not code): register the callback under each configuration's
  Redirect URL (currently unset), obtain **Advanced Access** via App Review for the config
  permissions, and move the app to **Live mode**. `client_business_id` persistence is a
  follow-up required only when the BISU Management API is implemented.
- `PUBLISHING_ENABLED` stays `false`; no live OAuth or publishing performed.
