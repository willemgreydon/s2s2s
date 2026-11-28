# Publishing Execution Engine (Phase 04)

The durable execution subsystem that turns an approval-bound publication artifact
(Phase 03) into a confirmed external post — recoverably, observably, and without
ever blind-replaying an uncertain outcome.

> Principles: **every publication is an obligation; every execution has a lease
> owner; every attempt leaves evidence; every uncertainty stays explicit; every
> retry must be justified; every confirmed publication has a receipt.**

## Components

| Concern | Where |
|---|---|
| Queue + current state + lease | `publication_targets` (evolved) |
| Immutable attempt history | `publication_attempts` |
| Confirmed external evidence | `publication_receipts` (append-only) |
| Transactional domain/exec events | `outbox_events` |
| Execution policy (pure) | `lib/shared/execution.ts` |
| Engine: claim, execute, recover, reconcile | `lib/server/publisher.ts` |
| Worker loop, identity, graceful shutdown | `worker/index.ts` |
| Operator cancel | `lib/server/content.ts::cancelPublication` + `/api/publications/cancel` |
| Execution visibility | `/api/state` (per-publication status/attempts/receipt) |

## Architecture

```mermaid
flowchart LR
  subgraph PG[PostgreSQL]
    PT[publication_targets<br/>state + lease]
    PA[publication_attempts]
    PR[publication_receipts]
    OB[outbox_events]
  end
  W[worker<br/>unique id] -->|recoverStaleLeases| PT
  W -->|claimDue SKIP LOCKED<br/>mint lease token| PT
  W -->|executePublication<br/>fenced writes| PT
  W --> PA
  W -->|confirmed| PR
  W --> OB
  A[provider adapter<br/>real: kill-switch gated] -.network.-> X[(Provider API)]
  W --> A
```

## State machine

States (reusing Phase 03 names where equivalent; one new runnable state `retry_wait`):

`scheduled → publishing → published | failed | needs_reconcile | needs_reauth | blocked | retry_wait | canceled`

| From | To | Trigger | Actor | Evidence / guard | Persistence |
|---|---|---|---|---|---|
| scheduled/retry_wait | publishing | due + bound + approved + account connected + not canceled | worker | `claimDue` SKIP LOCKED mints lease token | atomic UPDATE |
| publishing | published | adapter returned a receipt | lease owner | provider receipt | receipt + state + outbox in ONE tx (fenced) |
| publishing | retry_wait | failure with `certainty=not_executed` and repeatable code | lease owner | typed `FailureCode` + `retryPlan` | fenced tx; persistent `next_attempt_at` |
| publishing | needs_reconcile | failure with `certainty=executed\|unknown` | lease owner | typed code | fenced tx — **never auto-retried** |
| publishing | needs_reauth | `AUTHORIZATION_REQUIRED` | lease owner | token/account invalid | fenced tx + account flagged |
| publishing | blocked | `ASSET_INTEGRITY_FAILED` / `APPROVAL_INVALID` at preflight | lease owner | digest/approval check | fenced tx — no provider call |
| publishing | failed | `VALIDATION_FAILED` / `UNSUPPORTED_CAPABILITY` / retries exhausted | lease owner | typed code | fenced tx |
| publishing | canceled | `cancel_requested_at` seen at preflight (pre-dispatch) | lease owner | cancel flag | fenced tx — no provider call |
| scheduled/retry_wait/blocked | canceled | operator cancel | `publications.cancel` | — | tx + outbox |
| publishing (expired lease) | published \| needs_reconcile \| retry_wait | recovery decision table (below) | recovery worker | receipt / last attempt stage | fenced grab + tx |
| needs_reconcile | published | provider `inspect` confirms | reconciler | reconciled receipt | tx (receipt `reconciled`) |
| needs_reconcile | retry_wait \| failed | provider `inspect` confirms NOT executed | reconciler | inspect result | tx |

**Terminal-state protection:** `published` is never returned to a runnable state by
retry or recovery; `canceled`/`failed` are never silently reactivated; a confirmed
receipt is append-only (UPDATE trigger-blocked). A deliberate repost is a *new*
publication intent (a new scheduled target), not a reactivation.

## Lease lifecycle & fencing

`claimDue` mints a fresh `lease_token` (UUID) per claim and sets `lease_owner`,
`lease_expires_at`, `heartbeat_at`. Every authoritative worker write is **fenced**:
`WHERE id=$ AND lease_owner=$ AND lease_token=$ AND status='publishing'`. A stale or
superseded worker's write updates 0 rows and is a no-op — the newer owner is
authoritative (EXEC-03). Fencing protects *local persistence only*; it cannot
retract an external request already sent (see recovery Case D).

Timing relationships (defaults; `leaseMs` is configurable):

| Quantity | Default | Rationale |
|---|---|---|
| Poll interval | 5 s | responsiveness vs. DB load for 3-brand scale |
| Lease duration | 120 s | > the longest single operation (IG container poll ≈ 12×3 s + calls) |
| Max operation | bounded by provider `AbortSignal.timeout` (15–60 s each) | no unbounded external wait |
| Heartbeat | renewed at the dispatch boundary (fenced) | long ops extend the lease |
| Recovery | every poll tick, before claiming | stale leases reclaimed within one interval of expiry |

## Recovery decision table (stale lease)

A `publishing` row with `lease_expires_at < now()` is grabbed atomically (fenced on
the expiry) by exactly one recovery worker, which then decides from **durable
evidence only**:

| Evidence | Decision | Why |
|---|---|---|
| receipt row present | → `published` | confirmed; finalize, never re-send (Case E/F) |
| last attempt reached `dispatching`+ , no receipt | → `needs_reconcile` | dispatch may have published — uncertainty preserved (Case D) |
| only `preflight` reached (or no attempt) | → `retry_wait` now (or `needs_reconcile` if attempts exhausted) | non-execution is conclusive; safe (Cases A/B) |

## Error taxonomy → disposition

`lib/shared/execution.ts` maps a typed `(FailureCode, Certainty)` to a disposition.
The single safety rule: **`executed` or `unknown` certainty ⇒ `needs_reconcile`; only
`not_executed` may `retry_wait`.** Retry eligibility is *not* HTTP-status-derived —
a 500 after a publish request is `unknown`, a 429 before send is `not_executed`.

| Code | Typical certainty | Disposition |
|---|---|---|
| ASSET_INTEGRITY_FAILED, APPROVAL_INVALID | not_executed | blocked |
| AUTHORIZATION_REQUIRED | not_executed | needs_reauth |
| VALIDATION_FAILED, UNSUPPORTED_CAPABILITY | not_executed | failed |
| RATE_LIMITED, PROVIDER_UNAVAILABLE, NETWORK_ERROR, TIMEOUT, RESPONSE_INVALID | not_executed | retry_wait |
| …any of the above | executed / unknown | needs_reconcile |
| OPERATION_AMBIGUOUS | unknown | needs_reconcile |

## Retry policy

`retryPlan(attemptNo)` — bounded exponential backoff (5 s base, ×2, capped at 5 min)
with ≤20% jitter (no synchronized storm), honoring a provider `retry-after` floor,
`MAX_ATTEMPTS = 5`. `next_attempt_at` is persisted, so retries survive restarts (the
DB is the scheduler, never an in-memory timer). Exhaustion → `failed`.

## Reconciliation contract

`attemptReconcile` is **not** another publish. It calls the provider adapter's
`inspect` only when `supportsReconcile` is true — capability is never assumed
(unknown stays unknown; a provider without it returns `UNSUPPORTED`, an actionable
operator status). Outcomes: `CONFIRMED_PUBLISHED` (persist a `reconciled` receipt →
`published`), `CONFIRMED_NOT_EXECUTED` (→ `retry_wait`/`failed`), `INCONCLUSIVE`
(stay `needs_reconcile`), `UNSUPPORTED`. Receipt provenance is recorded in
`evidence_source` (`provider_confirmed` | `reconciled` | `operator_attested`).

## Receipt semantics

One receipt per target (`UNIQUE(target_id)`) — no conflicting receipts for one
logical publication; `(workspace_id, account_id)` composite FK prevents cross-destination
or cross-workspace association. Receipts are append-only. We never invent a remote id,
URL, or timestamp; if the DB transaction fails after a provider success, the operation
is treated as uncertain until recovery/reconciliation restores evidence.

## Cancellation semantics

Pre-claim (`scheduled`/`retry_wait`) → immediate `canceled`. In-flight (`publishing`)
→ `cancel_requested_at` recorded and honored at preflight (before dispatch); after the
dispatch boundary we cannot guarantee the provider did not accept it, so recovery keeps
it uncertain. Terminal/uncertain states refuse cancellation. **Cancellation never
deletes already-published remote content** (not in scope; Phase 12+).

## Security boundaries

- **Fail-closed, enforced twice:** the engine refuses unless `deps.enabled === true`,
  and real adapters additionally call `assertPublishingEnabled()` immediately before any
  network I/O — real provider traffic is impossible without `PUBLISHING_ENABLED=true`
  even if the engine is miswired. Tests inject fake adapters + an explicit `enabled`
  flag and never touch the env switch.
- Workspace isolation: `publication_attempts`/`publication_receipts` carry composite
  `(workspace_id, target_id)` / `(workspace_id, account_id)` FKs.
- No secrets in attempts, receipts, outbox payloads, or logs (sanitized detail,
  ≤700 chars; tokens only ever decrypted in-process at the dispatch boundary).
- Operator actions pass Phase 02 authorization (`publications.cancel`) + CSRF.

## Observability

`outbox_events` is the durable event stream (`publication.scheduled/claimed/published/
retry.scheduled/reconciliation.required/reconciled/failed/blocked/canceled`,
`worker.lease.expired`) committed in the same transaction as the state change
(at-least-once; consumers must be idempotent — no relay/consumer is built yet).
Queryable operational measures (counts by status, `attempt_count`, `next_attempt_at`,
expired-lease count via `lease_expires_at < now()`, `heartbeat_at` as worker last-seen)
are available directly on `publication_targets`. The Phase 12 operations dashboard
consumes these.

## Operational limitations (honest)

- Real-provider `inspect`/reconcile is **not** implemented (`supportsReconcile=false`
  for facebook/instagram/linkedin) — reconciliation is operator-driven for real
  providers until Phase 07–09. The automatic reconcile path is proven against the fake
  provider only.
- No multi-stage provider *operation journal* table — the attempt `stage`
  (`preflight`/`dispatching`/`done`) is the recovery signal; resumable multi-step
  uploads (IG container reuse across attempts) are Phase 07–09.
- Outbox has no relay/consumer yet (durable persistence + documented contract only).
- Heartbeat renews once at the dispatch boundary, not continuously mid-call; the lease
  is sized to cover the longest bounded operation instead.
- Local synthetic throughput only; not a production SLA.

## Multi-stage provider operation journal (Phase 05)
The Phase-04 attempt history records *efforts*; some providers need several
external operations per publication (media upload → container → processing →
publish → verify). `provider_operations` (`lib/server/operations.ts`) makes each
a durable, resumable unit so a new attempt never repeats a side effect.

- **Stable identity:** `(publication_id, op_key)` is unique; `op_key` is worker-independent, so resume keys on it — not on a process or lease.
- **Durable intent:** `recordIntent` writes `state='intended'` BEFORE the external call, and only if the caller owns the current publication lease. A resumed attempt that finds the row returns it unchanged (idempotent).
- **Intermediate evidence:** `setExternalRef` persists the provider's upload session / container / asset id as soon as it is known, so a later attempt discovers the checkpoint instead of recreating it.
- **Fencing:** every mutation is gated on the Phase-04 publication lease (`lease_owner`+`lease_token`+`status='publishing'`). A stale worker whose lease was superseded cannot overwrite a newer state.
- **Ambiguity:** an operation whose outcome is unknown is recorded `state='ambiguous', certainty='unknown'` and is never later treated as safe-to-repeat; continuation must verify (provider-specific `inspect` is Phase 07–09).

The real adapters do not yet drive the journal (that is provider-specific Phase
07–09 work); the durable foundation and its recovery semantics are in place and
tested (`tests/provider-auth.integration.ts`: durable intent, resume, stale-fence,
ambiguity, and an end-to-end interrupted upload that reuses its container and
publishes once).
