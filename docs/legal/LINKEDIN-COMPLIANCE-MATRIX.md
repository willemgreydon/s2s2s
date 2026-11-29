# LinkedIn API compliance matrix

Two distinct LinkedIn app identities (see `lib/shared/providers.ts`):
- **S2S2S Personal** (`linkedin`) — `implState: AVAILABLE`. Products: Sign In with
  LinkedIn using OpenID Connect + Share on LinkedIn.
- **S2S2S Community** (`linkedin_community`) — `implState: ACCESS_REVIEW_REQUIRED`,
  `publishAdapter: false`. **Not approved; `startAuthorization()` refuses any provider
  whose `implState !== 'AVAILABLE'`, so it cannot initiate OAuth even with credentials set.**

Sources reviewed 2026-11-29: linkedin.com/legal/l/api-terms-of-use,
.../marketing-api-terms, learn.microsoft.com/.../community-management-app-review,
.../restricted-use-cases, .../data-storage-requirements.

## Data requested (Personal app — active)
| Scope | Data | Why | Collected | Used | Stored | Shared | Retained |
|---|---|---|---|---|---|---|---|
| `openid` + `profile` | Member id, name, profile picture | Identify the authorizing member + display the connection | At authorization | Show connected account; attribute posts | Encrypted token + id/display in `accounts` | No | Until disconnect/deletion |
| `w_member_social` | Permission to post on the member's behalf | Publish member posts the user composes/approves | At authorization; used per publish | Create UGC posts via API | No member content fetched/stored beyond what the user authored here | No | Token until disconnect |

Not requested by the Personal app: `email`, connections, messages, follower lists,
audience analytics. Refresh tokens are used **only if** LinkedIn actually grants them
(`refresh: 'reauth'`). Revocation is reauth-based (`revoke: 'reauth_only'`).

## Data requested (Community app — GATED, not active)
Scopes `r_organization_social`, `w_organization_social`, `rw_organization_admin` are
requested **only after** Community Management API approval. Until then: not requested,
not collected, OAuth blocked. Destination access is verified via OAuth grants +
authorized organization roles — never assumed from the developer app Page.

## Consent / disclosure
- The OAuth consent screen alone is **not** treated as satisfying all disclosure
  requirements. A concise pre-authorization disclosure with a visible privacy-policy
  link + explicit affirmative authorization is the required pattern before accessing
  applicable member content. **Status: to implement in the connect flow (follow-up).**
- Privacy policy §5 discloses exactly which LinkedIn data is requested and why.

## Storage & deletion (data-storage-requirements)
- Tokens: AES-256-GCM, server-only, never logged (`vault.ts`). ✔
- Marketing/Community data (when live) is subject to **stricter deletion deadlines**
  than general account data — some categories within a small number of days. Do **not**
  apply a blanket 10-day rule to every category without confirming applicability per the
  current terms. Backups must not silently restore deleted LinkedIn data.
- Prohibited: using LinkedIn data for unauthorized profiling, advertising intelligence,
  resale, unrelated AI training, or other restricted use cases. Not done.

## Remaining approval dependencies
1. Community Management API review for the Community app (keep gated until approved).
2. Pre-authorization disclosure UI in the connect flow.
3. Per-category LinkedIn deletion deadlines wired into the deletion runbook once live.
