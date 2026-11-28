# s2s2s — Experience Upgrade (pass 1)

> Branch: `experience-upgrade` (off `phase-06-media-infrastructure`, commit `6eaa08f`).
> Scope: interface/interaction only. **No server, API, DB, worker, or publishing-gate
> changes.** Every surfaced number derives from the existing `/api/state` payload —
> no fabricated data, no fake analytics.

## Premise correction

The brief assumed a "generic technical dashboard." The actual starting point was a
single dense `components/Dashboard.tsx` (one client component, 11 views) + one hand-
tuned `app/globals.css`, already carrying the full Signal identity, a real activity
chart, responsive breakpoints and a11y affordances. The real deficiency was the one
the brief itself named: **weak functional composition** — sparse pages, decorative
static content, generic empty states — while the backend (durable publishing journal,
receipts, capability registry, verified media) stayed hidden. This pass surfaces that
depth. It stays inside the existing single-file structure and CSS vocabulary (no
speculative refactor).

## Shipped this pass (5 modules)

| Module | Commit | Change |
|--------|--------|--------|
| Overview | `8530510` | Operational command center: publication-pipeline status counts, review-queue, channel-health, **execution log** (attempt_count / failure_code / receipt evidence_source+confirmed_at+remote_url / next_attempt_at), 7-day activity chart. Replaced the decorative signal-flow panel. |
| Flow | `1a45c05` | Static decoration → live 4-lane lifecycle board (Draft → Approved → Scheduled → Delivered); delivered lane floats failed/needs_reconcile first; cards drill in. Compact SignalArtwork kept as brand header. |
| Pulse | `7af246e` | Sparse page → honest delivery intelligence: delivery success rate, status breakdown, confirmed-receipt list, delivery-by-channel counts. Platform-analytics roadmap note kept honest. |
| Calendar | `21466bd` | Flat list → navigable read-only month grid (count chips, red on attention states, click-day-to-filter, prev/next/Today). No reschedule faked (no update-time API). Also removed 2 unused imports (lint 6→4). |
| Review | `8e3bed5` | Plain caption text → channel-agnostic `PostPreview` card (exact composed artifact + attached asset + revision no.) so approval is of the exact artifact. |

Supporting type/helper changes: `Publication` type extended with the execution/receipt
fields the state API already returned; `Card`/`cardFromContent`/`cardFromPub`/`dayKeyOf`
helpers; `PostPreview` component.

## Verification (ran this session)

- `npm run typecheck` — **0 errors**.
- `npm run lint` — **0 errors, 4 warnings** (all pre-existing `window.location.href`
  navigations; down from 6 — two unused imports removed; **0 introduced**).
- `npm run build` — **PASS**, compiled successfully, **29 routes** (unchanged).

**NOT run this session** (be explicit): unit, integration, and Playwright e2e suites.
Rationale: changes are presentational client-only edits to the Overview/Flow/Pulse/
Calendar/Review view blocks; they touch no server code those suites cover, and the
channels/media e2e specs exercise views left untouched (their selectors unchanged).
The e2e suite also needs a provisioned disposable Postgres + media worker + Playwright
browser not set up here. Re-run `npm run test:e2e` before merge to confirm the shared
shell/nav still passes.

## Guarantees preserved

Publishing fail-closed gate untouched; no provider traffic; workspace isolation intact
(media still fetched per-workspace via `/api/media`, never the global blob); no OAuth/
token surface touched; no status reported without a confirmed receipt (Pulse/Overview
only show receipts that carry `confirmed_at`).

## Handoff — remaining modules (next pass)

- **Studio → unified composer** (highest remaining value): compose-once + per-channel
  variants via the existing `POST /api/content/variants`, live per-platform previews
  (extend `PostPreview`), attach verified media from the Library. This is net-new
  interaction + a modal, not just presentational — scope it as its own slice.
- **Sources**: surface last import run results (counts/outcomes) more richly.
- **Channels / Library / Developer / Settings**: already functional; cosmetic polish only.
- **Optional foundation**: extract semantic tokens + reusable primitives (Panel, Pill,
  EmptyState, ListRow, Modal) from the monolith before the next big module, if the
  single-file component becomes hard to extend.
