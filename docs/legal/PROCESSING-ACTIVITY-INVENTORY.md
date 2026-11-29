# Processing activity inventory (Art. 30 GDPR, factual)

Controller: Claus Nisslmüller e.U. (Mitterberger:Lab). Each activity is grounded in
the actual implementation; "Evidence" cites the code path. Data stored in Neon
(AWS EU Central 1, Frankfurt). No object-storage subprocessor is provisioned.

| # | Activity | Data subjects | Data categories | Source | Legal basis | Recipients | Retention | Deletion | Evidence |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Public website | Visitors | IP, request headers, runtime/security logs | Visitor + host | 6(1)(f) security | Vercel | Host log policy | Host rotation | Vercel-hosted; no app analytics/cookies |
| 2 | Authentication | Users | Email, scrypt password hash, auth outcomes, session records, roles, security events | User | 6(1)(b), 6(1)(f) | — | While active; sessions 7d idle / 30d abs | On request; session revoke on logout/disable | `lib/server/authz.ts`, `security.ts`, STATE.md §Security |
| 3 | Workspace mgmt | Users | Workspace names, membership, roles, audit records | User | 6(1)(b) | — | While active | On request | `lib/shared/permissions.ts`, `events` table |
| 4 | Social connections | Users | Platform/account/org id, display name, OAuth access token (+refresh if issued), granted scopes, expiry | User + platform (OAuth) | 6(1)(b) | Connected platform | Until disconnect/deletion | Token destroyed on disconnect | `lib/server/oauth.ts`, `vault.ts`, `connections.ts` |
| 5 | Content operations | Users | Drafts, captions, hashtags, media, approvals, schedules, publication state/receipts, job state, errors | User | 6(1)(b) | Connected platform (on publish) | While active | On request | `lib/server/content.ts`, `publisher.ts`, `media/jobs.ts` |
| 6 | Media storage | Users | Uploaded media bytes (content-addressed) | User | 6(1)(b) | — (host only) | While active | On request | `lib/server/storage/` (local backend; **no S3/R2 provisioned**) |
| 7 | Support & rights | Users | Email content, request metadata, proportionate identity-verification info | User | 6(1)(b), 6(1)(c) | — | As needed to handle + statutory | After closure | office@mitterbergerlab.at mailbox |

## Notes on accuracy
- **Tokens** are AES-256-GCM encrypted at rest, server-only, never logged/URL'd (`vault.ts`).
- **Disconnect ≠ provider revoke:** `disconnectAccount` destroys the *local* token and
  cancels pending jobs but does **not** call the platform to revoke (see runbook).
- **No private DMs/contacts/followers/analytics** are requested or received.
- **No automated profiling or AI-training** on personal data (Art. 22 N/A).
