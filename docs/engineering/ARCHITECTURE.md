# Architecture — s2s2s v0.1

## System topology

```mermaid
flowchart LR
    A[Content folders / manual draft] --> B[S1 Importer]
    B --> C[(PostgreSQL)]
    D[Next.js Studio / Review] <--> C
    D --> E[OAuth: Meta / LinkedIn]
    D --> F[S2 Approval]
    F --> C
    C --> G[Persistent worker / SKIP LOCKED]
    G --> H[Official provider APIs]
    H --> I[S3 Per-account receipt]
    I --> C
    C --> J[Calendar and Pulse]
```

`app`: server-side protected application; all mutation endpoints verify origin and membership. `lib/server`: encrypted platform access and platform-specific publishing. `worker`: independent process, never run as a client-side timer or serverless request. `db`: PostgreSQL transactions and event audit trail. The local filesystem is an ingest input and temporary media store, not yet a production durable object store.

## Canonical domain lifecycle

- Workspace: one per brand, owner membership. Future role matrix: owner, admin, editor, approver, analyst.
- Content: `draft` → `approved` → `scheduled` → `published`. Drafts may have local image assets.
- Target: a single content/account/schedule pair with `scheduled` → `publishing` → `published` on confirmed API receipt.
- Exceptions: `failed`, `needs_reauth`, `needs_reconcile`, `canceled`. Connection failure does not imply post failure; ambiguous requests require human checking.
- Events: append-only activity facts, scoped to the workspace. Further immutable provenance and retention controls required.
- OAuth token: AES-256-GCM at rest; the key must live in a managed secret store for real deployment. The starter does not yet implement rotation.

## Semantics

- An imported folder is fingerprinted from post.json, caption.md, hashtags.txt and asset bytes. Unchanged folders are skipped. Edited folders create a new version, not a mutation of an approved old record.
- Automatic scheduling requires global and per-post explicit authorization; a true `autoPublish` flag **does not** bypass required account selection.
- `publication_targets` has a unique `(workspace_id,idempotency_key)` constraint. Providers often do not support exact-once external publishing. A crash after the provider has accepted a request can leave the job in `publishing`; do not auto replay it.
- Queue claiming is atomic and at most one worker owns a due job through PostgreSQL row locking. Recovery and reconciliation of a crashed `publishing` job remain manual until the reconciliation workflow is implemented.
- Timestamps are stored in UTC by PostgreSQL. Browser schedule input uses the browser's local time zone and the API receives an ISO timestamp with offset. Explicit per-workspace IANA timezone preference is a roadmap item.

## Security boundaries

Server-only: PostgreSQL, OAuth client secrets, platform tokens, encryption key, importer and worker. Browser: authenticated UI and no tokens. Media signed URL: intentionally public to an external publishing platform for a limited time, scoped by HMAC and expiry. In production put media in private object storage and generate time-limited read URLs.

## Production architecture direction

Choose a persistent host for both web and worker (container workloads), managed PostgreSQL with TLS, a private object store plus signed CDN URLs, KMS-backed encryption, provider-specific rate limits and callback/webhook verification, formal OpenAPI resources, centralized observability and an operator reconciliation queue. Do not run the current `storage/media` folder on ephemeral hosting.
