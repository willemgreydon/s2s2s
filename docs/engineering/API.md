# Internal API contract — v0.1

All endpoints below (except login and the **signed** public media route) require a valid admin session. Mutation routes enforce `Origin === APP_URL`; workspace write operations also validate membership. JSON bodies and ISO timestamps.

| Method | Route | Function |
|---|---|---|
| GET | `/api/health` | minimal health status |
| POST | `/api/auth/login` | owner session |
| POST | `/api/auth/logout` | revoke session |
| GET | `/api/state` | scoped workspace dashboard |
| POST | `/api/import` | scan all configured content folders |
| POST | `/api/content` | create manual draft |
| POST | `/api/content/approve` | approve draft |
| POST | `/api/publications` | create per-account future jobs |
| DELETE | `/api/accounts` | disconnect account and destroy local token |
| GET | `/api/oauth/start?provider=meta|linkedin&workspaceId=<id>` | begin OAuth |
| GET | `/api/oauth/callback` | consume state and store scoped accounts |
| GET | `/api/public/assets/<id>?expires=<unix>&signature=<hmac>` | short-lived asset for Instagram fetching |

Example request after a browser login:

```json
{
  "workspaceId": "<existing workspace UUID>",
  "contentId": "<approved content UUID>",
  "accountIds": ["<connected account UUID>"],
  "scheduledAt": "2026-12-01T09:00:00+01:00",
  "idempotencyKey": "my-campaign-2026-12-01-v1"
}
```

`POST /api/publications` returns HTTP 202 with target IDs. This signifies accepted scheduling, **not published content**. `GET /api/state` carries per-target status and the remote ID, when available.

This is an internal browser session API, not yet the public API-first brand promise. For public `/v1`: separate API keys and workspace scopes, OpenAPI, contract tests, RFC 9457 errors, cursor pagination, rate limits, signed webhooks, API-key revocation and published SDK are roadmap items.
