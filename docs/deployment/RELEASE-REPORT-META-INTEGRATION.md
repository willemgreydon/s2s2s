# Release Report — Meta Integration Pass

**Date:** 2026-11-29 · **Branch:** `experience-upgrade` · **Author:** agent-assisted

**Scope reality:** This pass did the work that does **not** require operator browser OAuth.
Everything the Meta MCP server drives (app discovery/creation, use-case configuration,
business association, app-health, app-review, compliance) is **blocked on operator
authentication** and is listed under *Remaining operator actions*. No Meta app was created,
no MCP call was made, no live publication occurred. `PUBLISHING_ENABLED` stays unset (disabled).

Status legend: **IMPLEMENTED** = code exists & tested locally · **CONFIGURED** = settings/plugin in
place · **AUTHORIZED** = provider granted access · **TESTED** = exercised this pass ·
**DEPLOYED** = live on prod · **PRODUCTION-READY** = all gates passed.

---

## Developer tooling

- **Plugin installed:** `devtools@facebook` **v0.1.0** (MIT, Meta Platforms) — **CONFIGURED** this pass.
  Marketplace `facebook` (`GitHub facebook/agentic-tools`) was already registered; only the plugin
  install was missing. Installed at user scope; 14 skills on disk under
  `~/.claude/plugins/marketplaces/facebook/plugins/devtools/skills/`.
- **Skills available (14):** app-setup, app-health-check, app-review-prep, api-integration,
  api-health, compliance-check, search-docs, search-code-examples, debug-errors, debug-webhooks,
  debug-access-token, webhook-setup, whatsapp-business-integration, marketing-messages.
- **Local ZIP vs upstream:** `~/Downloads/agentic-tools-main.zip` inspected (not executed); its
  `plugin.json` (v0.1.0), `.mcp.json` endpoints and `marketplace.json` match the installed upstream
  package and the directive's verified config. No archive scripts were run; nothing copied into the
  app source tree.
- **MCP servers declared:** the plugin's `.mcp.json` declares `devtools`
  (`https://mcp.facebook.com/devtools`) and `whatsapp_business_tools`
  (`https://mcp.facebook.com/whatsapp_business_tools`), Streamable HTTP.
- **MCP connected:** **NO** — requires a Claude Code **session restart** to load the plugin's MCP
  servers, then operator OAuth. **MCP authenticated: NO. MCP tools available: NONE** this pass.
- **Duplicate configuration:** none introduced. No redundant marketplace or manual MCP entry; Neon,
  Vercel, GitHub and other existing MCP servers untouched. WhatsApp **not** configured (per directive).

## Developer application

| Field | Value |
|---|---|
| Target app | **S2S2S Social** (name `S2S2S Meta` was rejected by Meta — do not retry) |
| App ID | **unknown** — not discoverable without MCP OAuth; operator reportedly started the wizard manually |
| Business Portfolio | `1595407525103977` (Mitterberger:Lab) — **existing, reuse; do not recreate** |
| Association status | **unverified** (needs `devtools_business_list` / `devtools_app_business_manage`) |
| Mode | expected Development — **unverified** |

Registry (`docs/integrations/DEVELOPER-PORTAL-REGISTRY.md`) corrected this pass: app name
`S2S2S Meta` → `S2S2S Social`, with the portfolio-association note.

## Configured use cases

**None verifiable this pass** (requires MCP `devtools_app_use_cases`). Intended priority order
per directive §12: ① Facebook Pages ("Alles auf deiner Seite verwalten") → ② Instagram
("Messaging und Content auf Instagram verwalten") → ③ Threads ("Auf Threads API zugreifen").
Actual `use_case_key` values must be read from `list_available`, never invented. If Threads cannot
coexist, propose a separate **S2S2S Conversations** app (do not auto-create).

## Authorization

No permissions granted/verified this pass (no MCP, no App Review). Candidate permissions already
modeled in code (`lib/shared/providers.ts`):

- **Facebook Pages:** `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`
- **Instagram (via Facebook Login):** `instagram_basic`, `instagram_content_publish`, `pages_show_list`
- **Threads (future):** `threads_basic`, `threads_content_publish` — not wired.

Standard vs Advanced Access, Business Verification and App Review status: **unverified** — all require
operator/MCP. Do not claim Business Verification or Advanced Access until Meta confirms.

## Engineering (grounded in actual code)

| Provider | State | Evidence |
|---|---|---|
| **Facebook Pages** | **IMPLEMENTED** (OAuth + discovery; publish adapter present) | `lib/shared/providers.ts` `implState: AVAILABLE`; `lib/server/oauth.ts` `metaExchanger`: short→long-lived token exchange, `/me/accounts` Page discovery with per-Page tokens |
| **Instagram (Professional)** | **IMPLEMENTED** | Same Meta grant; IG business account discovered via `instagram_business_account` edge on each Page (`oauth.ts:200`). Media delivery via Phase-06 scoped grant (no raw public URL) |
| **Threads** | **NOT_IMPLEMENTED** | `providers.ts` `strategy: 'none'`, `implState: NOT_IMPLEMENTED`, `publishAdapter: false`. No accounts exist yet; kept unavailable for real publication — correct per directive §17 |

- **OAuth model (decision):** **Option B — Instagram API with Facebook Login.** A single Meta
  `meta_facebook_login` grant requests the union of Facebook + Instagram scopes
  (`oauth.ts:49-50`); IG is discovered through the linked Page. Justified by the existing
  Mitterberger:Lab IG account already linked to the Facebook Page. Confidential server-side client,
  no PKCE (protected by `state` + exact redirect URI + client secret).
- **Callback:** single route `{APP_URL}/api/oauth/callback`; provider carried in signed `state`, not
  in the URL. Documented in `docs/integrations/OAUTH-CALLBACK-REGISTRY.md`. Local
  `http://localhost:3000/api/oauth/callback`, prod `https://s2s2s.mitterbergerlab.at/api/oauth/callback`.
- **Credential config:** `META_CLIENT_ID`, `META_CLIENT_SECRET`, `META_GRAPH_VERSION` already in
  `.env.example` (section 10). Values **empty** — operator must fill from App Dashboard. App Secret is
  **not** returned by MCP; retrieve manually.
- **API version:** centralized via `META_GRAPH_VERSION` (default **v27.0**, consumed in `oauth.ts:185`).
  Repo is **ahead** of the v25.0 the directive cites; **not downgraded**. ⚠ v27.0 currency/deprecation
  **not independently re-verified** this pass (needs MCP changelog or live docs — OAuth-blocked).
- **Media requirements:** Phase-06 canonical media pipeline provides scoped, revocable, re-hashed
  delivery URLs for Instagram container creation (no bucket exposure). S3 real-endpoint remains an
  unverified environmental gate (see `PHASE-06-REPORT.md` §F).
- **Webhooks:** none required for publishing-only workflows; not subscribed.

## Security

- **Credential isolation:** OAuth tokens encrypted & server-only (existing vault); not logged. MCP
  developer auth is separate from S2S2S user auth — not conflated.
- **Workspace isolation / token encryption / session security:** unchanged from prior passes.
- **Publishing-disabled:** `publishingEnabled()` = `PUBLISHING_ENABLED === 'true'` only; enforced in
  worker + `executePublication` (`lib/server/env.ts`, `publisher.ts`). **Left disabled.**
- **Production security gates:** unchanged; not bypassed. No prod DB operations.

## Verification

- **Tests this pass:** none run — this pass added **no application code** (plugin install + two doc
  edits only). Prior Phase-06 regression stands: typecheck 0, lint 0 err, 107 integration pass. Not
  re-run here.
- **Build / deploy:** not run; nothing deployed.
- **Git:** changes staged for a focused docs commit (release report + registry name fix). SHA: _pending commit_.

## Remaining operator actions (ordered)

1. **Restart Claude Code** so the `devtools` plugin's MCP servers load.
2. Run **`/mcp`** → select **`devtools`** → complete browser OAuth with the Meta developer account
   (read-only + `business_management` for discovery; approve `manage` only when creating/associating).
3. Re-run this integration with MCP live to: discover **S2S2S Social** (`devtools_app_list`, paginate),
   verify/claim its App ID, confirm association to Portfolio `1595407525103977`, then add use cases in
   priority order (verify each via read before the next). **Do not create a duplicate app**; if absent
   from MCP but the operator sees it in the Dashboard, suspect missing OAuth and reauthorize.
4. **App Dashboard → Settings → Basic:** copy **App ID** → `META_CLIENT_ID`; **App Secret** →
   `META_CLIENT_SECRET` (secret is Dashboard-only, never via MCP). Set in `.env.local` (dev) and Vercel
   env (prod). Do **not** commit. Confirm `META_GRAPH_VERSION` current before changing.
5. Register the callback `https://s2s2s.mitterbergerlab.at/api/oauth/callback` (and localhost for dev)
   in the Meta app's Facebook Login settings.
6. Leave `PUBLISHING_ENABLED` unset until provider authorization + App Review are complete.

### Status summary

- **CONFIGURED:** devtools plugin v0.1.0 + 14 skills; `facebook` marketplace.
- **IMPLEMENTED:** Facebook Pages + Instagram OAuth/discovery/publish adapters; single-callback OAuth;
  centralized Graph version; encrypted server-only tokens; fail-closed publishing.
- **NOT IMPLEMENTED:** Threads adapter (future phase; no accounts).
- **NOT AUTHORIZED / NOT TESTED (this pass):** Meta MCP connection, app discovery/creation, use cases,
  business association, App Review, Business Verification, live publication.
- **NOT DEPLOYED / NOT PRODUCTION-READY.**
