# s2s2s — Master Plan (15 phases)

Authoritative roadmap. Do not merge/renumber phases casually. A phase is complete only when its acceptance criteria are **verified** (not merely built). Record external approvals/monitoring separately; never fabricate them.

Status legend: `done` · `in-progress` · `planned`.

| # | Phase | Status |
|---|-------|--------|
| 01 | Engineering Baseline | **done** |
| 02 | Identity & Workspace Isolation | **done** |
| 03 | Content Domain Architecture | **done** |
| 04 | Reliable Publishing Engine | **done** |
| 05 | Provider Authorization | **done** |
| 06 | Media Infrastructure | **done** |
| 07 | Facebook Pages | planned |
| 08 | Instagram Professional | planned |
| 09 | LinkedIn | planned |
| 10 | Folder-to-Social Automation | planned |
| 11 | Editorial Studio | planned |
| 12 | Operations Experience | planned |
| 13 | Intelligence & Analytics | planned |
| 14 | Production Hardening | planned |
| 15 | Deployment & Rollout | planned |

---

## 01 — Engineering Baseline — done
- **Objective:** reproducible, verifiable, safe foundation (deps, migrations, env validation, CI, publishing kill-switch).
- **Dependencies:** none.
- **Deliverables:** git repo + lockfile; typed env layer; fail-closed publishing gate + test; versioned migrations + seed; ESLint; GitHub Actions CI; engineering docs.
- **Acceptance:** typecheck/lint/test/build pass; migrations + seed verified on real Postgres; worker starts in safe mode; publishing disabled by default and proven. **All met** — see `PHASE-01-REPORT.md`.

## 02 — Identity & Workspace Isolation — done
- **Objective:** secure auth, roles, sessions, strict per-workspace authorization.
- **Dependencies:** 01.
- **Deliverables:** hardened session lifecycle (revocable, sliding + absolute lifetime, disable/password-change revocation), 6-role typed permission model + centralized `requirePermission`, DB-level cross-workspace composite FKs, login throttling, CSP + security headers, structured auth audit events, admin onboarding/recovery CLI.
- **Acceptance:** **All met** — adversarial authorization & isolation tests pass against real Postgres (13 integration + 7 new unit), authz enforced on every workspace-scoped mutation, throttling + CSP verified, worker still fail-closed. See `PHASE-02-REPORT.md`.
- **Documented release blocker (does not gate phase):** MFA not yet implemented — required before unrestricted internet-facing deployment (see `docs/security/SECURITY.md`).

## 03 — Content Domain Architecture — done
- **Objective:** immutable content revisions, channel variants, campaigns, approval binding.
- **Dependencies:** 02.
- **Deliverables:** migration `0003_content_domain` (campaigns; `content` as stable identity + working draft; immutable `content_revisions` + append-only triggers; immutable `content_variants`; digest-pinned `revision_assets`; `review_requests` / `approval_decisions` / `approval_accounts`; publication revision+variant+approval binding + runnable-bound CHECK + legacy `blocked` state); `lib/server/content.ts` domain service; worker payload resolution from the pinned variant/revision (not live content) with media-digest verification; importer rewritten onto the domain (external-ref identity, change→new revision, no auto-authorization); API routes for campaigns, revisions, variants, reviews, decisions; revision/approval surfaced in `/api/state`.
- **Acceptance:** **All met** — revisions/variants immutable (DB trigger); approvals bind exact revision + variant + enumerated accounts; a new revision/account never inherits approval; scheduled payloads pinned and unchanged by later edits; legacy pending publications `blocked` (no invented approvals); publishing kill-switch intact. 17 unit + 28 integration tests pass against real Postgres (15 new content-domain tests); fresh + legacy-upgrade migrations verified. See `PHASE-03-REPORT.md` and `docs/engineering/CONTENT-DOMAIN.md`.

## 04 — Reliable Publishing Engine — done
- **Objective:** durable queue, execution leases, idempotency, receipts, reconciliation.
- **Dependencies:** 03.
- **Deliverables:** migration `0004_publishing_engine` (lease/fencing/heartbeat/retry columns + `cancel_requested_at`; `retry_wait` status; `publication_attempts`, append-only `publication_receipts`, `outbox_events`); fenced atomic claim (`SELECT … FOR UPDATE SKIP LOCKED` + minted lease token); worker identity + recover-then-claim loop + graceful shutdown; evidence-based stale-lease recovery; typed `(code,certainty)` failure taxonomy; bounded persistent retry for provably-safe non-executions only; reconciliation engine + typed provider adapter (`inspect`/`supportsReconcile`); operator cancel (`/api/publications/cancel`) + execution visibility in `/api/state`; **Phase 03 NULL-digest fail-open closed** (byte-level re-hash blocks). Docs: `PUBLISHING-ENGINE.md`, `RUNBOOK-PUBLISHING.md`, `PHASE-04-REPORT.md`.
- **Acceptance:** **All met** — lease + SKIP LOCKED prevent double-execution (concurrency test); ambiguous/unknown outcomes are never blind-replayed (reconciliation tests, no duplicate send observed); confirmed publications carry a durable receipt; crash recovery is evidence-based. 20 unit + 43 integration tests pass against real Postgres (14 new failure-injection cases); fresh + Phase-03-upgrade migrations verified; publishing kill-switch intact (enforced twice); zero real provider traffic. See `PHASE-04-REPORT.md` and `docs/engineering/PUBLISHING-ENGINE.md`.

## 05 — Provider Authorization — **done** (2026-11-28)
- **Objective:** OAuth hardening, credential storage, account discovery, capability modeling.
- **Dependencies:** 02.
- **Deliverables:** RFC 9700-aligned OAuth; encrypted credential store with key versioning + rotation; revocation/deauth callbacks; capability matrix per provider.
- **Acceptance:** tokens server-only/encrypted/never logged; scopes validated at connect and before scheduling.
- **Delivered:** typed provider registry; durable single-use/provider-bound OAuth transactions (PKCE where supported); versioned context-bound credential vault + guarded key rotation; grant/account separation + explicit account selection with DB-enforced stable identity and substitution rejection; provider-aware fenced refresh engine; unknown-by-default capability registry; derived connection lifecycle; narrow worker credential resolver; **durable multi-stage provider operation journal** (the Phase-04 handover item); Channels API + minimal UI; `provider.*` audit events. Verified: typecheck/lint/build PASS; **31** unit + **59** integration tests; fresh + Phase-04-upgrade + idempotent migrations; key rotation k1→k2 (0 undecryptable). No real provider traffic. Live provider verification is UNVERIFIED pending operator app setup. See `PHASE-05-REPORT.md`, `docs/engineering/PROVIDER-AUTHORIZATION.md`, `CREDENTIAL-VAULT.md`, `docs/integrations/PROVIDER-SETUP.md`.

## 06 — Media Infrastructure — **done** (2026-11-28)
- **Objective:** durable object storage, validation, transforms, signed delivery.
- **Dependencies:** 03.
- **Deliverables:** migration `0006_media_infrastructure` (immutable content-addressed `media_objects` + trigger; upload lifecycle; idempotent `media_renditions`; durable `media_processing_jobs`; scoped `media_delivery_authorizations`; `assets.object_id` bridge); storage abstraction (local + S3-compatible, `lib/server/storage/`); byte-driven inspection (magic-number + decoder bounds); image (sharp) + video (ffmpeg, hardened) renditions through verified ingestion; durable media worker (kill-switch-independent); authorized private delivery + scoped signed provider delivery; publisher/importer rewired onto immutable objects (no `storage_path` fallback); legacy remediation CLI; reference-safe GC (off by default); media API + dashboard Library experience; Playwright browser smoke; bounded perf probe; docs (`MEDIA-INFRASTRUCTURE.md`, `MEDIA-OPERATIONS.md`, `PHASE-06-REPORT.md`).
- **Acceptance:** **Met for engineering completion** — MEDIA-01..15 enforced and tested (matrix in `PHASE-06-REPORT.md` §D); 107 integration + 60 unit + 2 browser smoke pass; immutable approved bytes proven dispatched after source change; safe legacy handling; provider-reachable signed HTTPS delivery; production refuses ephemeral local storage. **Carried forward (environmental release gates, not implementation):** real S3-compatible endpoint behavior, production backup/restore, Docker Compose / remote CI. See `PHASE-06-REPORT.md` §F.

## 07 — Facebook Pages
- **Objective:** complete, verified official Page publishing.
- **Dependencies:** 04, 05, 06.
- **Acceptance:** text + single-image publish verified against a **test** Page with asserted API receipt. (No real publishing until approved.)

## 08 — Instagram Professional
- **Objective:** image, carousel and supported video workflows.
- **Dependencies:** 07.
- **Acceptance:** container create → status poll → publish verified on a test account with receipts.

## 09 — LinkedIn
- **Objective:** member + organization publishing with approved capabilities.
- **Dependencies:** 05, 06.
- **Acceptance:** text and media posts verified on a test org/member with X-RestLi-Id receipt.

## 10 — Folder-to-Social Automation
- **Objective:** manifest v2, secure local sync agent, import lifecycle.
- **Dependencies:** 03, 04.
- **Acceptance:** local folder → ingest → draft/approve → schedule works offline-of-creator; auto-publish gated (global enable + per-post opt-in + explicit account IDs).

## 11 — Editorial Studio
- **Objective:** content management, channel previews, library, approvals UX.
- **Dependencies:** 03, 06.
- **Acceptance:** channel-specific previews + constraints; approval workflow with dedicated roles.

## 12 — Operations Experience
- **Objective:** calendar, job visibility, recovery controls, health, notifications.
- **Dependencies:** 04.
- **Acceptance:** cancel/edit/reschedule a publication; dead-letter dashboard; external post-status inspection.

## 13 — Intelligence & Analytics
- **Objective:** authorized provider insights, brand-aware AI assistance.
- **Dependencies:** 05, 07–09.
- **Acceptance:** analytics only from connected/authorized APIs; human oversight on AI-generated posts.

## 14 — Production Hardening
- **Objective:** security validation, full automated test suite, failure simulations, restore drills.
- **Dependencies:** all prior.
- **Acceptance:** OWASP ASVS review; backup+restore drill; worker supervision; trace IDs + alerting.

## 15 — Deployment & Rollout
- **Objective:** production infra, private release, onboarding, launch gates.
- **Dependencies:** 14; `docs/engineering/PRODUCTION-READINESS.md` gates.
- **Acceptance:** two always-on services (web + worker); managed Postgres; object storage; secrets in host manager; test accounts first, then one authorized brand at a time.
