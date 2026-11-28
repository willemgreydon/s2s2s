# Runbook — Publishing Execution

Operational procedures for the Phase 04 publishing engine. **Do not bypass the
safety model with uncontrolled SQL edits** — never set a row to `published` without
a real receipt, never flip `needs_reconcile` to `scheduled` to "just retry", never
set `PUBLISHING_ENABLED=true` to clear a backlog without verified provider config.

Read-only triage queries assume `publication_targets` (`pt`), `publication_attempts`
(`pa`), `publication_receipts` (`pr`), `outbox_events`.

## Quick state read
```sql
SELECT status, failure_code, attempt_count, next_attempt_at, lease_owner, lease_expires_at
FROM publication_targets WHERE id = :target;
SELECT attempt_no, stage, outcome, failure_code, certainty, started_at, completed_at
FROM publication_attempts WHERE target_id = :target ORDER BY attempt_no;
SELECT * FROM publication_receipts WHERE target_id = :target;
```

## Worker unavailable
- Symptom: due jobs (`status IN ('scheduled','retry_wait') AND scheduled_at<=now()`)
  not progressing; no recent `heartbeat_at`.
- Check: is any worker process alive? Is `PUBLISHING_ENABLED=true`? (If unset, the
  worker intentionally claims nothing — this is **not** a failure.)
- Action: start a worker (`npm run worker`). It auto-recovers stale leases on boot.
  No manual DB change needed. Multiple workers are safe (lease + SKIP LOCKED).

## Expired lease / stuck `publishing`
- A healthy worker reclaims `publishing` rows with `lease_expires_at < now()` every
  poll tick. If none is running, start one.
- Do **not** manually reset a `publishing` row. Recovery applies the evidence-based
  decision (receipt → published; post-dispatch → needs_reconcile; pre-dispatch →
  retry_wait). Manual reset risks a double-publish.

## Stuck publication (no progress, lease held)
```sql
SELECT id, status, lease_owner, lease_expires_at, now()-heartbeat_at AS since_hb
FROM publication_targets WHERE status='publishing' ORDER BY lease_expires_at;
```
Wait for the lease to expire (≤120 s past `lease_expires_at`) — recovery handles it.
If a worker is wedged, stop it (SIGTERM; it stops claiming and exits); another worker
or its own restart recovers the lease.

## Reconciliation required (`needs_reconcile`)
The external outcome is unknown. For a provider with `supportsReconcile=true`, run the
reconcile pass. For real providers (currently all `false`), reconcile manually:
1. Determine from provider's own UI/API whether the post exists.
2. **Published externally:** record operator-attested evidence (an authorized
   admin action; `evidence_source='operator_attested'` — documented as weaker than a
   provider-confirmed receipt) and set `published`. Never fabricate a remote id.
3. **Confirmed not executed, and still within approval/policy:** it may be made
   runnable again (`retry_wait`, `next_attempt_at=now()`).
4. **Still unknown:** leave `needs_reconcile`. Do not guess.

## Missing / invalid asset digest (`blocked`, `ASSET_INTEGRITY_FAILED`)
A required media asset has no verifiable pinned digest, missing bytes, or a
digest mismatch. The engine refuses — correctly (fail-closed media integrity).
- Do not "unblock" by nulling the check. Re-upload/re-pin the asset through the
  content domain (creates a new revision → re-approve → re-schedule). Legacy
  unverifiable assets are remediated in Phase 06; until then, affected publications
  stay blocked by design.

## Provider rate limit (`retry_wait`, `RATE_LIMITED`)
Automatic. Backoff honors `retry-after`. If a whole provider is throttled, expect
staggered `next_attempt_at` values (jitter prevents a synchronized storm). No action
unless attempts exhaust → `failed`, then investigate the provider account.

## Invalid approval (`blocked`, `APPROVAL_INVALID`)
The approval was revoked before dispatch. Re-review and re-approve the exact revision,
then re-schedule. Do not re-point the target at a different approval by hand.

## Provider authorization required (`needs_reauth`)
Token expired/invalid; the account is flagged `needs_reauth`. Reconnect the account
(Phase 05 flow). Scheduled targets will become claimable again once the account is
`connected` with a valid token.

## Unexpected duplicate suspicion
The engine never auto-republishes an uncertain outcome, and a confirmed receipt stops
re-sends. If you suspect a duplicate: inspect `publication_attempts` (one `dispatching`
stage per real send) and the provider's own post list. Report; do not "fix" by editing
receipts (append-only).

## Global publishing disable (kill switch)
Set `PUBLISHING_ENABLED` to anything other than `true` (or unset) and restart the
worker. It will claim nothing, recover nothing, and make no provider call. In-flight
uncertain operations remain recoverable when re-enabled.

## Safe worker restart
SIGTERM (or SIGINT) → the worker stops claiming new jobs, finishes/abandons safely,
leaves uncertain operations recoverable, and exits. Start a new worker; it recovers any
lease the old one held. No draining SQL required.
