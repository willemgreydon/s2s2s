# s2s2s — Technical Decisions

Concise log of significant decisions. For larger ones, add an ADR under `docs/adr/`.

## Phase 01

- **D1 — Publishing kill-switch is a dedicated env var, enforced at the execution boundary.**
  `PUBLISHING_ENABLED` (default off, must equal `"true"`) gates publishing in the worker loop *and* at the top of `executePublication`. Chosen over reusing `AUTO_PUBLISH_IMPORTED` (which only governs import auto-scheduling) so disabling is unambiguous and fail-closed. Defense-in-depth: worker won't claim (no DB side effect); the provider function also refuses.

- **D2 — Env validation stays lazy/startup, not import-time global.**
  `lib/server/env.ts` exposes `loadServerEnv()` (called at worker/migrate/seed startup) + the publishing gate. We did not eagerly validate at module import because tests set `ENCRYPTION_KEY` at runtime and `security.ts` already validates the key lazily at use. Avoids churn of rewiring every `process.env` read.

- **D3 — Plain SQL migrations with a tiny runner; no ORM / migration framework.**
  `scripts/migrate.ts` + `db/migrations/NNNN_*.sql`. Deterministic lexical ordering, per-file transaction, `schema_migrations(version,checksum)`, sha256 integrity check (modified applied migration = hard error), advisory lock for concurrency. Forward-only policy; rollback = new compensating migration. Keeps the scaffold's "no ORM" constraint.

- **D4 — Destructive reset is fail-closed against an explicit disposable allowlist.**
  (Hardened Pass-05.) `db:reset` is refused unless ALL hold: the target's pool-normalized endpoint identity is *positively verified* (Neon `ep-…` with `-pooler` stripped, or a loopback `host:port` — anything else is unverifiable → refused); it is explicitly listed in `DB_RESET_ALLOWED_ENDPOINTS` (never derived from `DATABASE_URL`); it is **not** in `DB_PROD_ENDPOINTS` and `NODE_ENV` is not `production`; and both `CONFIRM_DB_RESET=<dbname>` and `CONFIRM_DESTRUCTIVE=reset` are supplied. `NODE_ENV` and the DB name are confirmations only, never authorizers — this supersedes the old "URL contains `prod`" heuristic, which could not tell a prod Neon branch from a disposable one. Logic is a pure, DB-free function (`assertResetAllowed` in `scripts/migrate.ts`), covered by `tests/migrate-reset-guard.test.ts` (13 cases). Safety constraint #4.

- **D5 — ESLint flat config via `eslint-config-next` directly (no FlatCompat).**
  `eslint-config-next@16` ships flat-config arrays; `FlatCompat` double-wrapped them (circular JSON crash). Spread `core-web-vitals` + `typescript` configs directly. `next lint` is removed in Next 16, so `lint` calls `eslint` directly.

- **D6 — `--env-file-if-exists` in npm scripts.**
  Lets the same scripts load `.env.local` locally and use runner-injected env in CI (Node `--env-file` errors on a missing file).

- **D7 — Single schema source of truth.**
  Removed `db/schema.sql`; `setup-db.ts` is seed-only. Schema lives exclusively in `db/migrations/`.

## Phase 02

- **D8 — Evolve the existing custom session auth; do not adopt an auth framework.**
  Phase 01's opaque-token + server-side `sessions` table is already the recommended shape (revocable, no JWT, nothing sensitive in the client). We added lifecycle (status, rotation, absolute+inactivity lifetimes, revocation) rather than replace it with NextAuth/Lucia — fewer moving parts, no new dependency, and the DB session store was already present.

- **D9 — Sessions: sliding inactivity (7d) capped by an absolute lifetime (30d).**
  `expires_at` is the inactivity deadline, slid forward on activity (throttled to ≤1 write/hour via `last_seen_at`); `absolute_expires_at` is a hard cap set at creation. A session is valid only while both are future, the user is `active`, and it predates no password change — giving disable/password-change/recovery revocation for free.

- **D10 — Centralized typed permission model; one server authorization boundary.**
  `lib/shared/permissions.ts` is the single role→permission source of truth (pure, unit-tested). Every workspace mutation calls `requirePermission(userId, workspaceId, permission)`; middleware is not used as an authorization layer. Only permissions for implemented operations are enforced — no placeholder endpoints. Platform-admin is modeled separately from workspace roles (not implemented).

- **D11 — Workspace isolation enforced at the database, not only in queries.**
  Added composite UNIQUE `(workspace_id, id)` on `content`/`accounts` and composite FKs on `publication_targets`, so the "a publication must not reference another workspace's account/content" invariant holds even if application code regressed. The migration *detects and reports* (RAISE + rollback) legacy cross-workspace rows rather than silently reassigning ownership.

- **D12 — Throttling and audit live in Postgres, not in-memory.**
  `auth_attempts` (account+source scope, finite lock — never permanent, to avoid a DoS lockout) and the widened `events` table share the one infrastructure dependency we already have. Forwarded IP headers are trusted only behind an explicit `TRUST_PROXY_HEADER=true` proxy.

- **D13 — Keep scrypt for passwords in Phase 02; Argon2id deferred.**
  The spec prefers Argon2id but accepts an appropriately configured secure alternative. Node's built-in scrypt (already in `security.ts`, parameterized, constant-time compare) avoids adding a native dependency now. The hash format is self-describing (`scrypt:salt:hash`), so rehash-on-login to Argon2id is a clean future migration. Documented, not hidden.

- **D14 — CSP is enforced with a documented staged `script-src`.**
  Enforced (not report-only) CSP with `frame-ancestors 'none'`, `object-src 'none'`, prod `Strict-Transport-Security`, and no prod `unsafe-eval`. `script-src` still allows `'unsafe-inline'` because the app has no nonce pipeline yet; tightening to per-request nonces via middleware is the named follow-up. We do not claim strict CSP where it is not.

- **D15 — Onboarding/recovery is an admin CLI, not email or self-registration.**
  `scripts/admin.ts` (provision/recover/disable/enable) is the internal-release mechanism; generated credentials are shown once and never persisted or logged. A tokenized invitation/recovery table was deliberately *not* added as unused schema; it is a documented extension point for when a verified email/UI flow exists.

- **D16 — Split `lib/server/auth.ts` into a pure `authz.ts` + a thin request wrapper.**
  The pure layer (sessions, `requirePermission`, membership mutations, origin predicate) imports no `next/headers`, so the adversarial suite exercises the real service + Postgres constraints directly instead of mocking authorization. Routes still import from `@/lib/server/auth` unchanged.

## Phase 03

- **D17 — `content` = stable editorial identity + mutable working draft; each explicit save creates an immutable revision (hybrid model).**
  Rather than splitting into a new identity table, the existing `content` row stays as the durable identity *and* the current working draft (title/caption/hashtags), gaining `current_revision_id`, `campaign_id`, `external_ref`, `archived_at`, `created_by`. Publication-relevant payload is snapshotted into `content_revisions`. Chosen for the least churn to the importer and UI (both keep writing/reading the draft fields) while making every publishable artifact immutable. A revision is created on each explicit save/import — never per keystroke.

- **D18 — Revision/variant immutability enforced by a BEFORE UPDATE trigger, not only in code.**
  `reject_row_update()` raises on any UPDATE of `content_revisions`, `content_variants`, `revision_assets` (INV-03/04). DELETE is intentionally left to FK cascade (workspace/content teardown) and application policy never deletes approved artifacts; ALTER is unaffected so migrations/maintenance still work. Database-level because an application-only guarantee regresses silently.

- **D19 — Concurrency-safe revision numbering via `SELECT … FOR UPDATE` on the parent content row + `UNIQUE(content_id, rev_no)`.**
  `createRevision` locks the content row, reads `MAX(rev_no)+1`, inserts. The unique constraint is the backstop. Verified by a concurrent-creation test (5 parallel creations → gap-free unique numbers). No unprotected read-then-insert.

- **D20 — Approval binds the exact (revision, variant, enumerated account set); authority is the `approval_decision`, never a generic `content.status`.**
  `approval_decisions` + `approval_accounts` record the precise approved artifact and destination scope. A new revision changes `current_revision_id` so a prior approval no longer applies; a newly connected account is not in the enumerated `approval_accounts`. The worker claims on a non-revoked `approval_decision`, not on `content.status` (INV-05).

- **D21 — Single-owner approval is a convenience over the same review/decision primitives, not a second code path.**
  `/api/content/approve` calls `approveCurrentRevision`, which `submitReview` + `recordDecision` for the current revision across the currently connected publishable accounts (an explicit, enumerated scope). The explicit `/api/reviews` + `/api/reviews/decide` endpoints exist for the REVIEWER workflow and share the identical service functions — no blanket auto-approval, no duplicate lifecycle logic.

- **D22 — Channel variants are immutable and auto-created per provider at approval time.**
  A `content_variant` is pinned to a revision; editing one means creating a new variant (optional `predecessor_id` chain), so scheduled publications keep the exact variant they bound (INV-04). Because the current UI has no variant editor, approval auto-creates one default variant per approved provider, derived from the revision — every publication is variant-pinned without UI change. A full variant editor is Phase 11.

- **D23 — Media integrity by digest pinning, not storage introspection.**
  `assets` gains a SHA-256 `content_digest` (the importer already computed it and discarded it) and a `workspace_id`. `revision_assets` captures the ordered asset references *and their digests at revision time*; the worker refuses to publish if an asset's current digest no longer matches the pinned digest (INV-07). Legacy digests are backfilled from the content-addressed filename (`storage/media/<sha256>.<ext>`) where present, else left NULL (unverified) — never fabricated.

- **D24 — Publications bind revision + variant + approval with composite workspace FKs and a runnable-bound CHECK.**
  `publication_targets` gains `revision_id`, `variant_id`, `approval_id` (composite `(workspace_id, …)` FKs) and `CHECK (status <> 'scheduled' OR all three bound)`. The worker resolves its payload from the pinned variant/revision snapshot and pinned assets — never from live `content` (INV-06). This is the deterministic contract Phase 04 consumes.

- **D25 — Legacy publications are classified, never silently re-authorized.**
  `0003` moves existing pending (`scheduled`/`publishing`) targets to an explicit `blocked` state (preserving their history and error context) because they lack revision-bound approval evidence. Published/failed/canceled/needs_* rows are left exactly as-is. Legacy content gets a synthesized revision 1 from its current payload (a real digest, not fabricated) and `current_revision_id`, but **no** approval rows are invented — legacy "approved" content must be re-reviewed before it can publish.

- **D26 — Importer maps a source folder to one stable content identity via `external_ref`; a changed re-import appends a revision.**
  First import creates the content; an unchanged re-import is idempotent (via the `imports` hash); a changed re-import creates a *new immutable revision* of the same content and resets it to `draft` (so approval never carries over). Importer auto-scheduling was removed in Phase 03 — it previously inserted `publication_targets` directly, bypassing approval, which the binding invariant now forbids. `autoPublish` in the manifest is accepted but ignored; governed auto-approval is a later phase.

- **D27 — Transaction boundaries live in the domain service, reused by routes/importer/worker.**
  `lib/server/content.ts` owns every multi-entity operation (revision + asset pinning + draft advance; decision + scope + status; schedule + binding) inside one transaction, and accepts an optional existing `PoolClient` so the importer composes it into its own transaction. No route or worker re-implements lifecycle SQL.

- **D28 — Domain events reuse the existing `events`/`logEvent` table; no event bus yet.**
  `campaign.created`, `content.created`, `content.revision.created`, `content.variant.created`, `review.requested`, `review.approved`, `review.changes_requested`, `review.rejected`, `review.approval_revoked`, `publication.scheduled` are written within the same transaction as the change where it matters. A transactional outbox / async delivery is deferred to Phase 04, consistent with D1's single-infrastructure-dependency stance.

- **D29 — Execution leases live on `publication_targets`, not a separate table.**
  Lease owner, a minted `lease_token` (fencing), expiry and heartbeat are columns on the existing row (plus `publication_attempts` for history). Equivalent guarantees with fewer tables (the brief explicitly permits this); the queue, current state and lease stay co-located so claiming is one atomic `UPDATE`.

- **D30 — Atomic claim via `SELECT … FOR UPDATE SKIP LOCKED` + minted fencing token.**
  `claimDue` claims one due, fully-bound, approved, uncanceled row and mints a fresh `lease_token`. SKIP LOCKED gives at-most-one claim under concurrency without a read-then-update race; the token fences every later write (`WHERE lease_owner=$ AND lease_token=$ AND status='publishing'`), so a superseded worker's write is a no-op. Fencing protects local persistence only — it cannot retract an already-sent external request.

- **D31 — One new runnable status (`retry_wait`); ambiguity reuses `needs_reconcile`.**
  Rather than inventing a parallel vocabulary, Phase 04 adds only `retry_wait` (a provably-safe scheduled retry) and reuses Phase 03's `needs_reconcile`/`blocked`/`needs_reauth`/`canceled`. Avoids contradictory duplicate status representations.

- **D32 — Failure disposition is driven by typed `(code, certainty)`, never message matching.**
  `lib/shared/execution.ts` maps a typed `FailureCode` + `Certainty` to a disposition. The one safety rule: an `executed`/`unknown` outcome goes to `needs_reconcile`; only a proven `not_executed` may `retry_wait`. Retry eligibility is decoupled from HTTP status (a 500 after a publish request is `unknown`, not retryable).

- **D33 — Crash recovery is evidence-based, not time-based.**
  `recoverStaleLeases` grabs an expired-lease `publishing` row (fenced on expiry, so one recovery worker wins) and decides from durable evidence: a receipt → `published`; a last attempt that reached `dispatching` → `needs_reconcile` (never auto-republish); only-preflight → `retry_wait`. An expired lease is never, by itself, treated as a safe retry.

- **D34 — Durable intent before dispatch; the dispatch boundary is explicit.**
  An attempt row with `stage='preflight'` is written before any provider call; `stage` advances to `dispatching` immediately before the external request (the point after which a side effect may exist). Recovery and reconciliation read `stage` to distinguish conclusive non-execution from uncertainty. No table-per-operation journal yet — the `stage` signal suffices for single-call providers; resumable multi-stage uploads are Phase 07–09.

- **D35 — Confirmed receipts are append-only, one per logical publication; uncertainty is preserved over optimism.**
  `publication_receipts` has `UNIQUE(target_id)`, composite workspace/account FKs, an `evidence_source` provenance (`provider_confirmed`/`reconciled`/`operator_attested`), and an UPDATE-blocking trigger. If the DB transaction fails after a provider success, the operation is treated as uncertain until recovery/reconciliation restores the evidence — never reported `published` without a receipt. Remote ids/URLs/timestamps are never fabricated.

- **D36 — Transactional outbox on PostgreSQL; fail-closed enforced twice; DI harness instead of a kill-switch bypass.**
  Execution/domain events are written to `outbox_events` in the same transaction as the state change (at-least-once; idempotent consumers; no relay built yet). The publishing kill-switch is enforced both by the engine (`deps.enabled`) and by each real adapter (`assertPublishingEnabled()` at the network boundary), so real traffic is impossible without `PUBLISHING_ENABLED=true`. Tests inject fake adapters and an explicit `enabled` flag — a dedicated isolated execution harness, never a bypass of the production env switch.

## Phase 05 — Provider Authorization

- **D37 — Typed, secret-free provider registry with honest implementation states.**
  `PROVIDERS` (`lib/shared/providers.ts`) describes strategy, PKCE support, refresh strategy, requested scopes and an impl state (`AVAILABLE`/`CONFIGURATION_REQUIRED`/`NOT_IMPLEMENTED`/`MANUAL_HANDOFF`/`ACCESS_REVIEW_REQUIRED`…). Client credentials/endpoints live server-side (`lib/server/registry.ts`). Future providers are represented honestly; none fakes a connected account. Platform availability is distinct from per-account capability.
- **D38 — OAuth transactions are durable, single-use and multiply bound.** A `provider_authorization_transactions` row carries state digest, user, session hash, provider, client config, redirect URI and (sealed) PKCE verifier. `consumeTransaction` flips `pending→consumed` in one UPDATE bound to the initiating user+session; concurrent callbacks cannot both win; expiry enforced. Supersedes `oauth_states`.
- **D39 — State stored as a digest; PKCE verifier stored sealed; never plaintext.**
- **D40 — PKCE is implemented and tested but only sent where the provider documents it.** The three initial providers use confidential-client secret flows; we never emit `code_challenge` for them and document why (`PROVIDERS[*].pkceNote`) — no false PKCE claim.
- **D41 — Provider mix-up defense = exact provider binding in the persisted transaction + registry-fixed endpoints + exact redirect from `APP_URL`.** A code issued for one provider is never exchanged against another's endpoint; the callback cannot choose the endpoint. One trusted callback URI (not per-provider routes) keeps registration simple while staying mix-up-safe.
- **D42 — Credential vault: versioned, AEAD, context-bound envelopes (`v2:kid:iv:tag:ct`).** AES-256-GCM with AAD over `{workspace,provider,category,credentialId,grant,account}`; a copied envelope fails elsewhere (AUTH-07). Legacy `v1` stays readable (flagged) for back-compat. `credentialId` keys on the row id — the one invariant seal/refresh/rotation must agree on.
- **D43 — Version-aware keys; rotation is guarded, verified and CAS-fenced.** Active `ENCRYPTION_KEY`/`ENCRYPTION_KEY_ID` + historical `ENCRYPTION_KEYS_PREVIOUS`. `rotate-keys` re-encrypts, verifies equal plaintext before counting, persists under a `cred_version` CAS, and flags undecryptable credentials for reauth — never a placeholder. Keys live outside the credential database.
- **D44 — Grant vs account separation.** One authorizing user → one `provider_grants` row (+ sealed user token in `provider_credentials`) → possibly many `accounts`. Account access tokens stay in `accounts.encrypted_token` (worker-canonical), avoiding duplicate refresh-token rows.
- **D45 — Stable external destination identity enforced in the database.** `(provider, provider_account_id, workspace_id)` is immutable (trigger); reauthorization updates credentials, never identity; authorizing a different account during reconnect is rejected (`ACCOUNT_SUBSTITUTION`). Approvals bound in Phase 03 stay valid.
- **D46 — Explicit account selection, never auto-connect.** Discovery persists `provider_discovered_accounts` (sealed per-destination tokens); the user selects which to add, permission rechecked at persist time — critical for a user managing multiple brands/workspaces.
- **D47 — Capabilities are unknown by default with explicit evidence layers.** `provider_capabilities` records state + evidence source + api version + reason; requested≠granted≠capable; reauth/disconnect invalidate stale evidence; the worker refuses an operation lacking verified support (for accounts with registry evidence). Legacy accounts with no evidence keep Phase-04 behavior — the one documented compatibility boundary.
- **D48 — Refresh is provider-aware and fenced.** A refresh lease + `cred_version` CAS prevent double refresh (`LOCKED`) and stale overwrite (`STALE`, lease released); ambiguous/invalid-grant → `needs_reauth`; a still-valid refresh token is kept when the provider omits a replacement. No unconditional universal refresh.
- **D49 — Connection lifecycle is derived, not a redundant column.** `/api/channels` and the UI derive `ACTIVE/CONNECTED_UNVERIFIED/NEEDS_REAUTH/…` from `accounts.status` + capability evidence; `accounts.status` stays the single worker gate.
- **D50 — Durable multi-stage operation journal (`provider_operations`).** Intent recorded before each side effect, keyed by a worker-independent `op_key`; a new attempt resumes from persisted external ids instead of repeating a side effect; mutations fenced on the Phase-04 publication lease; ambiguous outcomes stay ambiguous/unknown and are never blindly repeated.
- **D51 — Narrow worker credential resolver; no weakening of Phase-04 safety.** The engine opens only the pinned account's token via the vault at the dispatch boundary, checks capability, preserves the fence, and keeps ambiguous/`needs_reconcile` state across auth errors (an auth failure never proves non-execution).
- **D52 — Local disconnect ≠ remote revocation.** Disconnect cancels pending jobs, destroys the local credential and invalidates capabilities while preserving receipts; a shared grant is not revoked; no remote revocation is claimed unless actually performed.

## Phase 06 — Media Infrastructure

- **D53 — One canonical media supply chain; `assets.object_id` bridges onto immutable content-addressed `media_objects`, never a parallel system.** Importer, publisher and private/provider delivery all resolve the *exact approved bytes* through immutable objects. The publisher BLOCKS (`ASSET_INTEGRITY_FAILED`) on any missing/tombstoned/digest-mismatched canonical object and NEVER falls back to the mutable `storage_path`. Legacy (`object_id` NULL) assets keep the equivalent read-once + digest-assert guarantee, not a weaker "the file exists" check.
- **D54 — Media type is decided by bytes, never by client-declared MIME/extension.** Magic-number sniff + decoder inspection (sharp/ffprobe); active content (SVG/HTML/XML) rejected; hostile-input bounds enforced (images ≤50 MP/≤12000px/≤300 frames; video ≤600 s/≤4096px + probe timeout). The stored `mime_type` is the verified one. Media subprocesses run with a minimal env allowlist (no secrets), no shell, fixed arg arrays.
- **D55 — Backend-agnostic storage with derived keys; production never silently uses ephemeral disk.** `StorageAdapter` over local (traversal/symlink-safe, atomic hard-link commit) and S3-compatible (private bucket, signed reads). Keys are content-addressed and derived server-side; client input never determines a path. `NODE_ENV=production` + `backend=local` is refused unless `MEDIA_ALLOW_LOCAL_IN_PROD=true`.
- **D56 — Media is part of the content domain: `content.read`/`content.create` gate it, with NO separate `media.read`.** The Phase-02 permission matrix is authoritative and defines no `media.read`; inventing one (an endpoint without a modeled permission) was rejected. The same permission is applied consistently across listing, direct retrieval, rendition retrieval and upload; a negative regression (`media-authz.integration.ts`) proves retrieval cannot bypass workspace/permission scope.
- **D57 — Provider delivery is a scoped, bounded, revocable, HMAC-derived grant; issuing authority is distinct from redemption authority.** A `provider_fetch` grant binds object + executing publication + account; the signed URL is a bearer derived from `id+expiry` (never stored/logged); the route re-hashes before serving. Issuing requires a live (`publishing`) target; redeeming requires only a valid signature within the bounded TTL and no revocation — so a legitimate asynchronous provider fetch is not invalidated merely because the worker lease ends.
- **D58 — Durable media processing runs independent of the publishing kill-switch; renditions are idempotent and single-flight; derived result objects are not primary library items.** Local transforms make no provider call, so the media job worker runs even when `PUBLISHING_ENABLED` is unset. `UNIQUE(workspace,source,spec_digest)` coalesces equivalent requests and identical output bytes dedup. A rendition RESULT is a committed object too, so the primary media listing excludes objects that are another object's rendition result (they appear nested under their source).
- **D59 — Legacy remediation and GC are conservative by construction.** Remediation binds a canonical object to a legacy asset ONLY when current bytes provably match the historical digest; uncertain assets (missing/mismatched digest, unsafe path, missing bytes, unsupported) are preserved and left blocked; no immutable revision binding is mutated, no legacy file deleted, no approval fabricated — uncertain media is re-ingested through the authenticated flow requiring renewed approval. GC is OFF by default, reference-safe (assets/renditions/live grants), two-stage tombstone→sweep with grace + `FOR UPDATE` re-check.

## EXP-04 — Living Signal Engine (parallel UI track, presentational only)

- **D60 — Canonical organic-signal assets are a documented, unmet dependency; the engine ships behind a flag, never fabricating approved branding.** The approved archive `S2S2S_Organic_Signal_Shapes_20x_1280px.zip` (Figma page *16 · Organic Signal Shapes*, 20 × 1280px transparent PNG masters) was not present in the repo or any accessible asset location, and no Figma integration was connected. Per EXP-04 §03 the typed asset contract + engine were implemented and the exact expected directories created (`public/brand/organic-signals/`, `assets/brand/organic-signals/masters/`). `CANONICAL_ASSETS_PRESENT=false` in `components/brand/signal-engine/manifest.ts`; while false the engine renders an **explicitly experimental** procedural geometry adapter (`data-experimental="true"`), never labelled or activated as approved artwork. Dropping the 20 masters into the public dir and flipping the flag activates canonical artwork with no code change.
- **D61 — Shape→lifecycle semantic mapping is a provisional dev convenience, not approved meaning.** The manifest assigns each of the 20 stable ids a round-robin `source`/`synthesis`/`social` association so the engine can pick a shape per S1/S2/S3 slot. This is a documented design decision only; no meaning is asserted about the approved geometry. Revisit when the real artwork and its intended associations are available.
- **D62 — Brand motion is CSS/SVG-only, bounded, and opt-out-complete.** No Canvas/WebGL (EXP-04 §10): parallax is a compositor-only translate/rotate driven by CSS custom properties written in a rAF-batched `usePointerField` (no per-frame React state, no per-frame layout — rect cached + refreshed on scroll/resize/intersection), paused offscreen (IntersectionObserver) and on `document.hidden`, fully cleaned up. `useMotionPreference` (System/Full/Reduced/Off, persisted; defaults to System) resolves via the pure `resolveMotion` — Reduced and Off are fully static and functionally complete. Decorative shapes are `aria-hidden`. The existing global `prefers-reduced-motion` rule is the backstop. Integrated at the Overview brand slot (§08.A); broader lifecycle/state-driven integration (§07/§08 B–H) and Studio/Composer deep refinement remain open and require browser verification.

## EXP-04.2 — Premium editorial Studio + Composer (parallel UI track, presentational only)

- **D63 — Studio becomes an editorial card grid, not a flat list.** The administrative full-width record list was replaced with a responsive `.studio-card` grid: provenance rail + kind label, strong title, 3-line clamped caption, restrained graphite tag pills with +N overflow, a derived metadata line (word count · tag count · revision · attachment), a state-keyed accent rail, compact contextual actions, and lift/lime hover. Graphite material preserved; lime used selectively (rail/primary action/focus). Presentational only — no server/API/DB/gate change.
- **D64 — Composer gains desktop split + mobile progressive disclosure.** Desktop keeps the editor|preview split; mobile adds an Edit/Preview segmented control (`composerPane` state, `data-pane`) and sticky, `env(safe-area-inset-bottom)`-aware primary actions so Save is always reachable. Per-field counters, live hashtag chips, provider-identity preview cards, and an explicit "rendering · not a publish destination" label clarify previews vs destinations. No media attachment affordance was added — `POST /api/content` takes no media, and inventing it was out of scope.
- **D65 — Visual-evidence fixtures are drafts-only, created through the real backend.** `seedEditorial` posts deterministic drafts via same-origin `fetch` (CSRF-safe) and is idempotent across a project's shared e2e DB. Approval/scheduling/published states were NOT seeded because single-owner approval requires a connected publishable account (OAuth), which is out of this milestone's scope; the fixture is therefore the honest state of a fresh, channel-less workspace. State differentiation for approved/scheduled/published lives in the card/`StatePill` CSS.
- **D66 — The axe gate fails on serious/critical WCAG 2.1 A/AA only, under reduced motion.** Automated scans wait for a stable rendered state (reduced motion disables entrance animations; otherwise a mid-fade capture reads a false low-contrast). Moderate/minor findings (e.g. Studio h1→h3 heading-order) are logged for manual follow-up, not failed. This is an automated floor, explicitly NOT a claim of full WCAG conformance. Real violations resolved: `--muted2` AA contrast bump; workspace emblem rendered via a CSS pseudo-element and the command-trigger shortcut badge dropped (decorative glyphs were tripping `label-content-name-mismatch`, which counts visually-present text even under `aria-hidden`); redundant metric-card `aria-label` removed; `.ws-option-role`/`.chip-note` → `--muted`.

## EXP-05 — Atmospheric Intelligence (parallel UI track, presentational only)

- **D67 — A single centralized, decorative Atmosphere layer provides reactive depth; it never competes with the material token system or touches business logic.** `components/Atmosphere.tsx` renders one `position:fixed; z-index:-1; pointer-events:none; aria-hidden` layer behind content on every shell (public hero/reading, auth, workspace). ONE centralized `pointermove` listener writes viewport-normalized `--mx/--my`, rAF-batched (no per-frame React state, no layout reads); the spotlight moves only via a GPU `translate3d`. Intensity presets scale a single `--atmo` custom property (hero > auth > overview > workspace > reading) so operational surfaces stay calm. Reactivity is gated on the existing `useMotionPreference` (Reduced/Off → static spotlight, no listener); SSR renders static-first. Material hierarchy L0–L5 + reusable `.material`/`.edge-light`/`.spotlight` recipes extend the existing graphite palette (lime stays accent-only) rather than introducing a second design system (§08). CSS/SVG only — no Canvas/WebGL, no backdrop-filter in the atmosphere, `@supports`-guarded glass on `.material.floating`. Verified: typecheck 0, lint 0 errors (5 pre-existing warnings), isolated build PASS (29 routes), landing+login screenshots captured at 1440×900 and 393×852 with no horizontal overflow. Browser E2E/perf and the landing(B)/Overview(C) redesigns are subsequent EXP-05 commits.
