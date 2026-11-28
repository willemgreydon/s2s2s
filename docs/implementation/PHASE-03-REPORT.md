# Phase 03 — Content Domain Architecture — Implementation Report

**Project:** s2s2s · **Branch:** `phase-03-content-domain` · **Date:** 2026-11-28
**Predecessor:** Phase 02 (identity & workspace isolation), commit `69c9cce`.

## A. Executive result

The flat, mutable content model (where the worker resolved `caption`/`hashtags`
**live** from the `content` row at publish time) has been replaced by a versioned,
governed content domain:

- A content item is a **stable identity + working draft**; every editorial save or
  changed import creates an **immutable revision** (append-only, DB-trigger enforced).
- **Immutable channel variants** pin to a revision; editing one creates a new variant.
- **Media references are digest-pinned** at revision time; the worker refuses to
  publish if an asset's bytes changed since approval.
- **Approvals are durable decisions bound to an exact revision, variant and
  enumerated account set.** A new revision or a newly connected account never
  inherits a prior approval. Revocation blocks still-pending publications.
- **Scheduled publications bind `(revision, variant, approval, account)`** and the
  worker resolves its payload from that pinned artifact — never from live content.
- **Campaigns** group content without coupling lifecycles.
- **Legacy data** is classified safely: revision 1 synthesized, pending publications
  `blocked`, no approvals or digests fabricated.

Verified against a real disposable Postgres 16: 17 unit + 28 integration tests pass
(15 new content-domain tests), fresh and legacy-upgrade migrations succeed, build
passes, worker remains fail-closed. No provider traffic occurred.

## B. Final domain architecture

See `docs/engineering/CONTENT-DOMAIN.md` for the entity diagram, lifecycles,
transaction boundaries, permissions, API contracts and failure scenarios. Entities:
`campaigns`, `content` (identity + draft), `content_revisions`, `revision_assets`,
`content_variants`, `assets` (+digest/workspace), `review_requests`,
`approval_decisions`, `approval_accounts`, and an evolved `publication_targets`.

## C. Engineering changes

- **Database:** `db/migrations/0003_content_domain.sql` — campaigns; `content`
  evolution (`campaign_id`, `external_ref`, `archived_at`, `created_by`,
  `current_revision_id`, widened editorial status); `assets` (`workspace_id`,
  `content_digest`, composite unique + workspace FK); `content_revisions`
  (append-only trigger, composite FKs, `UNIQUE(content_id, rev_no)`);
  `revision_assets`; `content_variants` (append-only); `review_requests`,
  `approval_decisions`, `approval_accounts`; `publication_targets`
  revision+variant+approval binding, composite FKs, runnable-bound CHECK, `blocked`
  status; legacy backfill + classification.
- **Content domain:** `lib/server/content.ts` — `createContent`, `createRevision`,
  `createVariant`, `submitReview`, `recordDecision`, `revokeApproval`,
  `approveCurrentRevision`, `scheduleApprovedPublication`, plus canonical
  `payloadDigest`. Single transaction per op; composable `PoolClient`.
- **Revisions/variants:** immutable, trigger-enforced; concurrency-safe numbering.
- **Media references:** digest pinning; worker digest verification.
- **Campaigns:** `/api/campaigns` (GET/POST), workspace-consistent `content.campaign_id`.
- **Editorial governance:** review/decision/revoke primitives; single-owner convenience.
- **Publication binding:** worker `claim()` keys on a non-revoked approval; `executePublication` resolves from the pinned variant/revision + pinned assets.
- **API:** `/api/content`, `/api/content/revisions`, `/api/content/variants`,
  `/api/content/approve`, `/api/reviews`, `/api/reviews/decide`, `/api/campaigns`,
  `/api/publications` (rewired), `/api/state` (surfaces current revision + approval);
  added `CONFLICT`→409 to `responseError`.
- **Importer:** rewritten onto the domain — `external_ref` identity, change→new
  revision, asset digests stored, auto-scheduling removed (approval bypass).
- **UI:** `Content` type extended with revision/approval fields; approval state is
  reflected via status (an edit resets to `draft`) and backend rejections surface.
- **Testing:** `tests/content.integration.ts` (15 tests); `tests/isolation.integration.ts`
  adjusted (non-runnable status) to keep its composite-FK coverage under the new CHECK.

## D. Invariant verification matrix

| Inv | Statement | Enforcement boundary | Status |
|---|---|---|---|
| INV-01 | Workspace ownership consistent across all relationships | DB composite FKs + service | PASS |
| INV-02 | Stable identity independent of revisions | Schema + service | PASS |
| INV-03 | Revision payload immutable | DB trigger + service | PASS |
| INV-04 | Variant immutable; edit → new artifact | DB trigger + service | PASS |
| INV-05 | Approval bound to exact revision/variant/accounts | DB (`approval_*`) + service + worker | PASS |
| INV-06 | Publication payload deterministic (pinned, not live) | DB binding + CHECK + worker | PASS |
| INV-07 | Asset change can't alter an approved artifact | `revision_assets.digest` + worker verify | PASS |
| INV-08 | Lifecycle transitions attributable | `events`/`audit()` in-transaction | PASS |
| INV-09 | Multi-entity ops transactional | Domain service | PASS |
| INV-10 | No publication bypasses the kill-switch | Phase 01 gate (unchanged) | PASS |

## E. Verification matrix

| Command / category | Status | Result | Evidence |
|---|---|---|---|
| `npm run typecheck` | RAN | PASS | clean |
| `npm run lint` | RAN | PASS | 0 errors, 7 pre-existing warnings (0 new) |
| `npm test` (unit) | RAN | PASS | 17/17 |
| `npm run test:integration` | RAN | PASS | 28/28 (13 isolation + 15 content-domain) |
| `npm run build` | RAN | PASS | 20 routes compile |
| `npm run db:migrate` (fresh) | RAN | PASS | 0001+0002+0003 apply; idempotent re-run no-op |
| Legacy Phase-02 upgrade | RAN | PASS | rev 1 synthesized; pending→`blocked`; digest backfilled; 0 approvals invented |
| Concurrency (parallel revisions) | RAN | PASS | 5 parallel → gap-free unique rev numbers |
| Adversarial (immutability, cross-workspace, inheritance, revocation) | RAN | PASS | within the 15 content-domain tests |
| Worker fail-closed boot | RAN | PASS | "Publishing DISABLED (fail-closed)" |
| Docker Compose | NOT RUN | UNVERIFIED | no Docker in env (disposable PG used) |
| Remote GitHub Actions | NOT RUN | UNVERIFIED | local only |

Test counts: unit 17, integration 28 (concurrency + adversarial included in the 28).

## F. Migration report

- **New migration:** `0003_content_domain.sql`.
- **Fresh DB:** all three migrations apply; idempotent re-run is a no-op; checksum integrity preserved (forward-only).
- **Existing Phase-02 DB:** `0003` applies over legacy data; revision 1 synthesized; `current_revision_id` set; `assets.content_digest` backfilled from content-addressed paths (NULL where unverifiable); pending publications → `blocked`; history untouched; no fabricated approvals/authorship.
- **Requires** the `pgcrypto` extension (standard contrib) for the legacy `digest()` backfill; `CREATE EXTENSION IF NOT EXISTS pgcrypto` is included.
- **Remaining uncertainty:** legacy assets whose filenames are not content-addressed keep a NULL digest (correctly marked unverified) and should be re-verified in Phase 06.

## G. Remaining risks

- Legacy assets with NULL `content_digest` cannot be integrity-verified until re-imported (Phase 06). The worker only blocks on a *mismatch*, so a NULL-pinned legacy asset would publish unverified — acceptable pre-provider, flagged for Phase 06.
- Importer auto-scheduling removed; governed auto-approval for imports is a later phase.
- **Carried from Phase 02 (unchanged):** MFA (HIGH), nonce-based CSP (MEDIUM), audit-retention automation (LOW), Docker Compose (UNVERIFIED), remote CI (UNVERIFIED).

## H. Git status

Branch `phase-03-content-domain` off `69c9cce`. Changes committed after verification
(see commit in the PR / log). No remote push. No secrets or real credentials committed.

## I. Phase 04 readiness

Ready. See the handover in `STATE.md`. The worker already resolves an **immutable,
approval-bound artifact** (revision + variant + pinned assets); stable fields and the
approval-validity/destination-binding checks are in place; legacy publications are
classified `blocked`. Phase 04 adds durable leases, heartbeats, stale-lease recovery,
attempt/receipt persistence, typed failure classification, retry policy for
provably-safe errors, reconciliation, and a transactional outbox — none of which the
Phase 03 content domain blocks.
