# s2s2s — Content Domain Architecture (Phase 03)

The content domain turns raw signals into **structured, versioned, governed,
distributable** content without losing provenance or editorial integrity. It is
the stable foundation every later content capability builds on.

Four principles hold throughout:

1. **Every content artifact has an identity.**
2. **Every editorial change has a version.**
3. **Every approval has an exact scope.**
4. **Every publication has a deterministic source.**

## Entities

```mermaid
erDiagram
  workspaces ||--o{ campaigns : owns
  workspaces ||--o{ content : owns
  campaigns  ||--o{ content : groups
  content    ||--o{ content_revisions : "has versions"
  content    ||--o| content_revisions : "current_revision_id"
  content    ||--o{ assets : "working-draft media"
  content_revisions ||--o{ revision_assets : "pins (ordered, digest)"
  assets            ||--o{ revision_assets : "referenced by"
  content_revisions ||--o{ content_variants : "channel adaptations"
  content_revisions ||--o{ review_requests : "submitted for"
  review_requests   ||--o{ approval_decisions : "decided by"
  approval_decisions ||--o{ approval_accounts : "authorizes exactly"
  accounts           ||--o{ approval_accounts : "scoped to"
  content_revisions ||--o{ publication_targets : "pinned payload"
  content_variants  ||--o{ publication_targets : "pinned artifact"
  approval_decisions ||--o{ publication_targets : "authorized by"
  accounts           ||--o{ publication_targets : "destination"
```

| Entity | Responsibility | Mutability |
|---|---|---|
| `campaigns` | Group related activities; own lifecycle (`DRAFT/ACTIVE/COMPLETED/ARCHIVED`), independent of child content state. | mutable metadata |
| `content` | Durable editorial identity **and** the current mutable working draft; carries organizational metadata (campaign, external ref, archival) and `current_revision_id`. Workspace ownership never changes via update. | mutable draft |
| `content_revisions` | Immutable point-in-time snapshot of publication-relevant payload (title, caption, hashtags, language, accessibility, `payload_digest`). Monotonic `rev_no`. | **append-only** (trigger) |
| `revision_assets` | Ordered media references a revision pins, each with the asset's digest **at revision time**. | **append-only** (trigger) |
| `content_variants` | Immutable channel adaptation pinned to one revision (provider, format, overrides, `artifact_digest`). | **append-only** (trigger) |
| `assets` | Stored bytes; SHA-256 `content_digest`, workspace-scoped. Content-addressed on disk. | digest set at import |
| `review_requests` | The exact artifact submitted for evaluation (content + revision + optional variant + destination scope). Lifecycle `PENDING→APPROVED/CHANGES_REQUESTED/REJECTED/CANCELED/SUPERSEDED`. | status mutable |
| `approval_decisions` | Durable, append-only editorial decision bound to an exact revision/variant; revocable via `revoked_at`. | append + revoke only |
| `approval_accounts` | The precise set of destination accounts an approval authorizes. | append-only |
| `publication_targets` | A scheduled publication bound to `(workspace, content, revision, variant, approval, account)`. The worker's deterministic source. | status machine |

## Lifecycles

**Editorial (`content.status`)** — display + importer/UI compatibility; **not** the
publication permission: `draft → in_review → (approved | changes_requested) → scheduled → published`
and `… → archived`. A new revision (manual edit or changed re-import) resets to `draft`.

**Review (`review_requests.status`)** — `PENDING → APPROVED | CHANGES_REQUESTED | REJECTED | CANCELED | SUPERSEDED`.

**Approval (`approval_decisions`)** — append-only; a decision is `APPROVED/CHANGES_REQUESTED/REJECTED`
and, if approved, may later be **revoked** (explicit lifecycle op, never a rewrite).

**Publication (`publication_targets.status`)** — `scheduled → publishing → published | failed | needs_reconcile | needs_reauth`,
plus `canceled` and the Phase-03 `blocked` (unbound/legacy or approval-revoked). Full
execution state machine is Phase 04.

## Invariants & enforcement boundary

| Invariant | Enforced at |
|---|---|
| INV-01 Workspace ownership | DB composite `(workspace_id, id)` FKs across every relationship + domain service |
| INV-02 Stable identity | `content` identity separate from `content_revisions`; domain service |
| INV-03 Revision immutability | DB `BEFORE UPDATE` trigger on `content_revisions` + append-only service |
| INV-04 Variant immutability | DB `BEFORE UPDATE` trigger on `content_variants`; new edit → new variant |
| INV-05 Exact approval binding | `approval_decisions`(revision/variant) + `approval_accounts`; service validates at schedule; worker claims on non-revoked approval |
| INV-06 Publication determinism | `publication_targets` revision+variant+approval binding + runnable CHECK; worker resolves payload from the pin, not live content |
| INV-07 Asset integrity | `revision_assets.digest` pinned at revision time; worker refuses on digest mismatch |
| INV-08 Auditability | `events`/`audit()` written in the same transaction as the change |
| INV-09 Transactional integrity | `lib/server/content.ts` — one transaction per multi-entity op |
| INV-10 No implicit publication | Phase 01 `PUBLISHING_ENABLED` kill-switch unchanged (worker + `executePublication`) |

## Transaction boundaries

`lib/server/content.ts` owns every multi-entity operation in a single transaction
and accepts an optional `PoolClient` so the importer composes it into its own
transaction:

- **createRevision** — lock content `FOR UPDATE` → next `rev_no` → insert revision →
  pin ordered `revision_assets` with digests → advance working draft + `current_revision_id` → reset `status='draft'` → event.
- **recordDecision** — lock review request → insert decision → (if approved) write `approval_accounts` → update review + content status → event.
- **scheduleApprovedPublication** — lock content → resolve current revision → validate accounts, applicable non-revoked approval covering all accounts, provider capability, pinned variant per provider → insert bound `publication_targets` (idempotent) → `status='scheduled'` → event.
- **revokeApproval** — set `revoked_at` → `blocked` any still-`scheduled` targets on that approval → event.

## Permissions (Phase 02 boundary, unchanged)

| Operation | Permission |
|---|---|
| create content / campaign / revision / variant / submit review | `content.create` / `content.update` |
| approve / decide / revoke | `review.decide` |
| schedule publication | `publications.schedule` |
| read | `content.read` |

## API contracts

| Method & path | Purpose |
|---|---|
| `POST /api/content` | Create content + revision 1 |
| `POST /api/content/revisions` · `GET ?workspaceId&contentId` | Append a revision · list immutable history |
| `POST /api/content/variants` | Create an immutable channel variant for a revision |
| `POST /api/content/approve` | Single-owner approve of the current revision for connected accounts |
| `POST /api/reviews` | Submit a review request (explicit REVIEWER workflow) |
| `POST /api/reviews/decide` | Record a decision, or `{action:'revoke'}` an approval |
| `GET /api/campaigns` · `POST /api/campaigns` | List · create campaign |
| `POST /api/publications` | Schedule approved publications (revision+variant+approval-bound) |

Errors: `UNAUTHORIZED`→401, `FORBIDDEN`/`INVALID_ORIGIN`→403, `NOT_FOUND`→404,
`CONFLICT`→409 (idempotency-key reuse with different params), `THROTTLED`→429,
`INVALID_INPUT`→400, provider preflight→422. Foreign-workspace resources surface
as `INVALID_INPUT`/`NOT_FOUND`, never a distinguishable "exists" signal.

## Important failure scenarios

- **Edit after approval** → new revision, `status='draft'`; scheduling the content now fails `INVALID_INPUT` (the old approval binds the old revision). Already-scheduled targets keep their old pinned revision and are unaffected.
- **Approval revoked** → new scheduling refused; still-`scheduled` targets `blocked`. An already-completed remote publication cannot be undone internally (Phase 04 reconciliation territory).
- **Asset bytes change** → the revision's pinned digest no longer matches; the worker refuses to publish and marks the target for reconciliation.
- **Foreign-workspace account/content/asset** → rejected by composite FK (`23503`) and by the service's workspace-scoped queries.
- **Idempotency-key reuse with different parameters** → `409 CONFLICT`.

## Legacy migration strategy

`0003_content_domain` over a Phase-02 database:
- synthesizes revision 1 for each content row from its current payload (a real digest; **no** fabricated authorship/approval);
- backfills `assets.content_digest` from the content-addressed filename where present, else NULL (unverified);
- moves pending (`scheduled`/`publishing`) publications to `blocked` — preserved, never reset to runnable;
- leaves `published`/`failed`/`canceled`/`needs_*` history untouched;
- creates **no** approvals — legacy content must be re-reviewed before it can publish.
