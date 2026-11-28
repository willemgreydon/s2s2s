# Phase 04 — Reliable Publishing Engine — Implementation Report

**Branch:** `phase-04-publishing-engine` · **Date:** 2026-11-28 · **Predecessor:** `2708ca8` (Phase 03)

## A. Executive result

Phase 04 delivers a **durable, lease-owned, recoverable** publishing execution engine
on the existing PostgreSQL foundation. Publications now execute under a fenced lease
(no double-execution), record immutable attempt history and confirmed receipts, classify
failures by type + certainty, retry only provably-safe non-executions, quarantine every
uncertain outcome for reconciliation (never blind-replay), and recover cleanly from
worker crashes. The Phase 03 NULL-digest fail-open integrity hole is closed. All verified
against real Postgres with a deterministic fake provider; **zero real provider traffic**.

Scope is the **verifiable core** of the phase gate plus the mandated integrity fix.
Deliberately deferred (documented, not silently dropped): a multi-stage provider
*operation journal* table, an outbox relay/consumer, live-provider reconciliation,
operational UI redesign, and a load-test harness — see §H.

## B. Final publishing architecture

State machine, lease/fencing, recovery table, error taxonomy, retry, reconciliation,
receipts and outbox are specified in `docs/engineering/PUBLISHING-ENGINE.md`. Summary:
`publication_targets` carries the queue + current state + the lease; `publication_attempts`
is immutable per-effort history; `publication_receipts` is append-only confirmed evidence;
`outbox_events` is the transactional event stream. `claimDue` (SKIP LOCKED + minted lease
token), `executePublication` (fenced writes), `recoverStaleLeases`, and `attemptReconcile`
live in `lib/server/publisher.ts`; pure policy in `lib/shared/execution.ts`.

## C. Engineering changes

- **Database:** `0004_publishing_engine.sql` — lease/fencing/heartbeat/retry columns +
  `cancel_requested_at` on `publication_targets`; `retry_wait` status; composite
  `UNIQUE(workspace_id,id)`; partial claim/lease indexes; `publication_attempts`,
  `publication_receipts` (append-only), `outbox_events`; legacy `publishing` → `needs_reconcile`.
- **Worker:** unique identity; recover-then-claim loop; fenced single-job execution;
  graceful shutdown (stop claiming, leave uncertain work recoverable).
- **Provider execution interface:** typed `ProviderAdapter` (`execute`/`inspect`/
  `supportsReconcile`); real FB/IG/LinkedIn wrapped as adapters that assert the kill-switch
  at the network boundary and throw typed `ProviderError(code, certainty)`.
- **Reliability:** lease + fencing + heartbeat; stale-lease recovery decision table;
  bounded persistent retry; reconciliation engine; durable receipts.
- **Security:** fail-closed enforced twice (engine flag + adapter assertion); composite
  workspace FKs on attempts/receipts; sanitized detail; operator cancel behind
  `publications.cancel` + CSRF.
- **API:** `/api/state` extended with per-publication execution visibility;
  `POST /api/publications/cancel`.
- **Observability:** `outbox_events` transactional event stream; queryable metrics on
  `publication_targets`.
- **Testing:** `tests/execution.test.ts` (pure policy); `tests/publishing.integration.ts`
  (14 failure-injection cases + cancel) against real Postgres + fake provider.
- **Docs:** `PUBLISHING-ENGINE.md`, `RUNBOOK-PUBLISHING.md`, this report; STATE/MASTER-PLAN/DECISIONS updated.

## D. Execution invariant matrix

| Inv | Enforcement boundary | Status |
|---|---|---|
| EXEC-01 authorized artifact | `SELECT_TARGET` joins pinned revision+variant+approval; composite FKs | PASS |
| EXEC-02 exclusive ownership | `claimDue` `FOR UPDATE SKIP LOCKED` + minted lease token | PASS (test A) |
| EXEC-03 fenced persistence | every write `WHERE lease_owner/lease_token match` | PASS (test B) |
| EXEC-04 durable intent | attempt row + `stage` persisted before dispatch | PASS (tests C/D) |
| EXEC-05 explicit uncertainty | `certainty` + `needs_reconcile`, never forced to pass/fail | PASS (tests E/H) |
| EXEC-06 safe retry | `disposition()` retries only `not_executed` | PASS (tests G/H, unit) |
| EXEC-07 recoverability | `recoverStaleLeases` decision table | PASS (tests C/D/F) |
| EXEC-08 independent destinations | per-target rows + state | PASS (test N) |
| EXEC-09 durable evidence | `publication_receipts` (append-only) + attempts | PASS (tests P/E/F) |
| EXEC-10 transactional consistency | receipt + state + outbox in one tx | PASS (test P) |
| EXEC-11 fail-closed | engine flag + adapter `assertPublishingEnabled()` | PASS (test Q, unit) |
| EXEC-12 asset integrity | `verifyAssets` re-hashes bytes; NULL/mismatch block | PASS (test L) |
| EXEC-13 workspace isolation | composite `(workspace_id,…)` FKs | PASS (Phase 03 suite + schema) |
| EXEC-14 bounded execution | provider timeouts; `MAX_ATTEMPTS`; capped backoff; bounded recovery batch | PASS (unit) |
| EXEC-15 observable outcomes | status/attempts/receipt/next_attempt + outbox | PASS (API + tests) |

## E. Failure-injection results (fake provider; zero real traffic)

1. **Concurrent workers (A):** two claims on one due job → exactly one wins; no second claim. ✔
2. **Crash before dispatch (C):** recovered to `retry_wait` (conclusive non-execution). ✔
3. **Provider success + lost response (E):** → `needs_reconcile`, **no auto-retry**, `inspect` found it → `published` + `reconciled` receipt; **execute() called once** (no duplicate). ✔
4. **Provider success + persistence failure (F):** durable receipt present, stuck `publishing` → recovered to `published`, **execute() called zero** more times. ✔
5. **Stale/superseded worker completion (B):** fenced write rejected; real owner completed. ✔
6. **Approval revocation (K):** blocked at preflight, no provider call. ✔
7. **Missing/invalid asset digest (L):** NULL and mismatch both `blocked`, no provider call; valid digest publishes. ✔
8. **Crash after dispatch (D):** → `needs_reconcile`, never auto-republished. ✔
9. **Ambiguous timeout (H):** `needs_reconcile`, no retry scheduled. ✔
10. **Safe retry + exhaustion (G):** `retry_wait` with future `next_attempt_at`; exhausts to `failed`. ✔

**Duplicate external submissions observed: none** in any scenario.

## F. Verification matrix

| Command / category | Status | Result | Evidence |
|---|---|---|---|
| `npm run typecheck` | PASS | 0 errors | clean |
| `npm run lint` | PASS | 0 errors, 7 warnings | all 7 pre-existing; 0 introduced |
| `npm test` (unit) | PASS | **20** (17 prior + 3 execution policy) | — |
| `npm run test:integration` | PASS | **43** (28 prior + 14 failure-injection + 1 cancel) | 3× re-run, no flakes |
| `npm run build` | PASS | routes compile incl. `/api/publications/cancel` | — |
| Fresh migration (0001–0004) | PASS | all apply; idempotent re-run no-op | checksum integrity |
| Phase 03 → 04 upgrade | PASS | `published` preserved, in-flight → `needs_reconcile`, no fabricated receipts | §G |
| Worker fail-closed boot | PASS | "Publishing DISABLED" with `PUBLISHING_ENABLED` unset | — |
| Real provider traffic | PASS | **none** — kill-switch intact; tests use fake adapters | — |

All DB/runtime checks ran against a throwaway local Postgres 17 cluster (no Docker).
Docker Compose and remote CI remain UNVERIFIED here. CI (`.github/workflows`) runs the
integration suite with Postgres; the new tests are picked up by the `tests/*.integration.ts`
glob (no CI edit required).

## G. Migration report

`0004_publishing_engine` — forward-only, transactional, checksum-integrity-checked.
Fresh DB: 0001–0004 apply cleanly. Upgrade from a valid Phase 03 DB with a representative
`published` row and an in-flight `publishing` row: the published row (and its `remote_id`)
is untouched; the in-flight row moves to `needs_reconcile` with an explanatory message —
**no attempts or receipts fabricated**, no historical state reset into a runnable state.

## H. Remaining risks (by severity)

- **HIGH — MFA** before internet-facing production (carried from Phase 02).
- **MEDIUM — Real-provider reconciliation not implemented** (`supportsReconcile=false`);
  operator-driven until Phase 07–09. Ambiguous real posts require manual inspection.
- **MEDIUM — Production media infra / unverifiable legacy assets** (Phase 06). Phase 04
  now *blocks* execution on such assets (safe), as required.
- **MEDIUM — Nonce-based CSP** (carried from Phase 02).
- **LOW — Outbox relay/consumer not built** (durable persistence + contract only).
- **LOW — No multi-stage operation journal** (attempt `stage` suffices for recovery now;
  resumable uploads are Phase 07–09).
- **LOW — audit-retention automation; cosmetic lint warnings** (carried).
- **UNVERIFIED — Docker Compose, remote GitHub Actions, live provider behavior.**

## I. Git status

Branch `phase-04-publishing-engine` off `2708ca8`. No remote push. Throwaway DB env
(`.env.local`) is gitignored and not committed.

## J. Phase 05 readiness

See STATE.md "Phase 05 handover". The execution engine exposes a typed provider
adapter contract, a capability flag (`supportsReconcile`, unknown-by-default), a
`needs_reauth` path and account flagging, and credential decryption isolated to the
dispatch boundary — the surfaces Phase 05 (Provider Authorization) must satisfy. No
execution-architecture deficiency blocks real provider integration; the main gap is
per-provider `inspect`/reconcile + resumable multi-stage uploads, owned by 07–09.
