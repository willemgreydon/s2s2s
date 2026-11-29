# Cookie and local-storage registry

Audited 2026-11-29 (grep over `app/`, `components/`, `lib/`). S2S2S uses **one**
strictly necessary cookie and **no** browser storage for personal data.

| Key | Type | Purpose | Provider | Duration | Classification |
|---|---|---|---|---|---|
| `s2s2s_session` | Cookie | Opaque authenticated session token (HttpOnly, Secure in prod, SameSite=Lax, host-only, explicit path) | First-party | Session / sliding 7d idle, 30d absolute | **Strictly necessary** |

- `localStorage`: **none** (grep found no personal-data usage).
- `sessionStorage`: **none**.
- No analytics, advertising or tracking cookies.

## Consent assessment (TKG 2021 § 165 / ePrivacy)
The session cookie is strictly necessary to provide the explicitly requested
authenticated service, so it is exempt from prior consent. Because there is **no**
non-essential storage or tracking, **no cookie-consent banner is required or
implemented** — a decorative banner would be misleading and is deliberately omitted.
If any optional tracking is added later, valid prior consent must gate it before it
runs, and this registry + the privacy policy §10 must be updated first.

Source: `lib/server/authz.ts` (`COOKIE_NAME = 's2s2s_session'`); session semantics in
STATE.md §Security.
