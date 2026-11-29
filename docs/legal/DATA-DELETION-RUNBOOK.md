# Data deletion runbook (operator-facing)

How to action a deletion/disconnect request. Grounded in the actual code; do **not**
run destructive operations against production during testing (use disposable DBs).

## 1. Disconnect a single social account (self-service, in-app)
Channels → select account → disconnect. Code: `disconnectAccount`
(`lib/server/connections.ts`), reached via `DELETE /api/accounts`.
Effect, verified in code:
- Cancels pending/scheduled publications for that account (`scheduled`,`retry_wait` → `canceled`).
- Overwrites `accounts.encrypted_token = 'revoked'` (local token destroyed, not just flagged).
- Sets `accounts.status = 'disconnected'`; invalidates capability evidence.
- Preserves `publication_receipts` (audit).
- **Does NOT** call the provider to revoke the grant, and does **not** delete the shared
  user grant/refresh credential (other accounts may depend on it). The member must also
  revoke at the platform's own app settings for full revocation.

## 2. Full personal-data / account / workspace deletion (manual request)
Trigger: email to office@mitterbergerlab.at, subject `S2S2S — Data Deletion Request`,
from the account email, naming the workspace.
Steps:
1. Verify requester owns the account email (and workspace membership/role for workspace scope).
2. Disconnect all the user's accounts (step 1) — removes all stored tokens.
3. Delete account identity, sessions, owned workspace content/media/approvals/schedules.
4. Remove the shared user grant + sealed credential (`provider_grants`,
   `provider_credentials`) once no owned account references it.
5. Preserve only legitimately necessary audit/statutory records; log the deletion in `events`.
6. Confirm completion to the requester within one month (Art. 12(3) extension if complex).

## 3. Guards (do not skip)
- Backups: do not restore a backup that reintroduces deleted provider data (Neon age-out only).
- Never request or accept passwords / OAuth tokens / API keys by email.
- Use isolated disposable Postgres for any rehearsal (see POSTGRES-PROVISIONING.md); the
  destructive reset guard (`scripts/assertResetAllowed`) blocks production-shaped targets.

## 4. Known gaps (tracked)
- No automated platform deauthorization/deletion callback endpoint yet.
- No self-service "delete my account" button yet — this manual runbook is the process.
- Regression coverage for disconnect token-destruction: see `tests/` (add if absent).
