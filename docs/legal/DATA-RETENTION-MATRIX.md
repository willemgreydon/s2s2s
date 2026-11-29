# Data retention matrix

**Important:** S2S2S runs **no automated time-based deletion** today. Periods below
are either implemented (sessions) or stated as objective criteria. Fabricated fixed
periods are deliberately avoided; concrete periods + automated enforcement are tracked
as engineering follow-up (see "Follow-up").

| Data category | Retention rule | Implemented? | Deletion mechanism |
|---|---|---|---|
| User account + password hash | While active; until deletion request | Manual | On request |
| Sessions | 7-day sliding idle, 30-day absolute cap; immediate revoke on logout/disable/pw-change | **Yes** | Automatic + revoke |
| OAuth access/refresh tokens | Until disconnect or account deletion | Destroy-on-disconnect **yes** | `disconnectAccount` overwrites token; full deletion on request |
| Connected-account metadata | Until disconnect/deletion | Manual | On request |
| Workspace data (names, members, roles) | While active | Manual | On request |
| Draft publications / content / media | While active | Manual | On request (+ conservative GC off by default) |
| Published-content records + receipts | Preserved as audit evidence | By design | Retained; not auto-deleted |
| Failed jobs / job state | Operational; bounded retry then terminal | **Yes** (bounded) | Terminal states retained for audit |
| Audit / security logs (`events`) | Security + abuse-prevention; limited period | Manual | Periodic purge (follow-up) |
| Runtime logs | Vercel host policy | Provider | Provider rotation |
| Database backups | Neon operational backup policy | Provider | Age-out; not restored to reintroduce deleted data |
| Support communications | As needed to handle request | Manual | After closure |
| Statutory records (commercial/tax, Austria) | Legally required period (e.g. 7 years UGB/BAO) | Manual | After statutory period |

## Provider-specific overrides
- **LinkedIn Marketing / Community Management data** (only once that integration is
  approved and used): stricter provider deletion deadlines apply per data category —
  see `LINKEDIN-COMPLIANCE-MATRIX.md`. These override the generic "on request" rule.

## Follow-up (engineering)
1. Define and implement per-category automatic retention/purge for audit logs and
   orphaned content.
2. Implement the platform deauthorization/deletion callback endpoint (currently absent).
3. Confirm Neon backup retention window and document it as a concrete number.
