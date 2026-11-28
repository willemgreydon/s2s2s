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

---

# Experience Upgrade — Pass 2 (header IxD · mobile nav · editorial studio)

> Continues on `experience-upgrade`. Same contract: interface/interaction only —
> **no server, API, DB, worker, or publishing-gate changes.** Verified in a real
> browser (Playwright chromium) against a disposable Postgres + media worker.

## Shipped

1. **Header-first navigation** — removed the permanent 238px `<aside class="sidebar">`.
   Brand + workspace switcher now live in a sticky top bar; the 11 views are a
   horizontal `.nav-bar` tab strip (overflow-scroll, active tab in Signal Acid).
   `.app-layout` is a single column.
2. **Fullscreen mobile navigation** — below 920px the tab strip hides and the menu
   button opens a real fullscreen `.mobile-nav` dialog (`role=dialog aria-modal`):
   brand + close, workspace switcher, large-tap-target nav list, status footer.
   Replaces the old slide-in drawer + scrim.
3. **Editorial Studio composer** — the "New signal" modal is now a multi-channel
   composer: compose-once (title / caption with live count / hashtags), channel
   chips, and **honest** live per-platform previews (real documented char limits,
   over-limit truncation) via the existing `composeCaption`. Saves a real
   channel-agnostic draft through `POST /api/content`; destination accounts are
   still chosen at schedule time (matching the existing flow). A `Compose` entry
   point was added to the Studio view header.

## Research → implementation mapping

- **Buffer** (multi-account composer, per-channel preview) → the compose-once form +
  channel chips + per-platform preview column. *Not copied:* per-channel text
  variants are not persisted (the backend stores one caption; variant binding is a
  Phase-03 concern) — the composer is honest about this in an inline note rather
  than offering an input that silently discards per-channel edits.
- **Planable / Hootsuite** (channel-aware preview, publication states) → live preview
  cards per selected platform; existing lifecycle/calendar views unchanged.
- **Sprout / Metricool** (structured workspace, header-level workspace switching) →
  workspace switcher promoted into the global header; nav is now a persistent
  top-level tab strip instead of a left rail.
- Character limits are public documented values, used only to shape the preview —
  never to assert a delivery outcome.

## Verification

- `npm run typecheck` — **0 errors**.
- `npm run lint` — **0 errors, 4 warnings** (all pre-existing `window.location.href`; 0 introduced).
- `npm run build` — **PASS**, compiled successfully, 29 routes.
- `npm run test:e2e` — **2/2 pass** (channels, media) in real chromium after the nav
  restructure; the media upload→rendition→isolation flow is unaffected.
  - One e2e helper (`tests/e2e/helpers.ts goToView`) was updated: its `role+name`
    button selector became ambiguous once a view offers its own nav quick-links, so
    it is now scoped to the `Main navigation` landmark (its actual intent).
  - Visual smoke (temporary spec, since removed) confirmed the three new surfaces
    render correctly on desktop and at a 390px mobile viewport.

---

# Pass 03 — Dialog correctness, composer robustness & accessibility

Scope for this pass was deliberately narrowed (with the operator) to the highest-value,
lowest-risk slice of the Pass 03 brief: **production-quality dialog behaviour, composer
save robustness, and the accessibility of those surfaces.** The larger brief items
(architectural decomposition of `Dashboard.tsx`, CSS consolidation, motion polish,
full responsive audit) were **intentionally deferred** — see *Remaining limitations*.

## 1. Initial assessment

- All three overlays (mobile navigation, Editorial Studio composer, schedule modal)
  were rendered as plain `div`/`form` elements. The mobile nav carried
  `role="dialog" aria-modal="true"` but **no focus management**: no focus trap, no
  Escape dismissal, no background scroll lock, no focus restoration to the opener.
  The composer and schedule modals had **no dialog semantics at all**.
- A **failed composer save** set the shared `error` state, which renders in the
  content area *behind* the modal overlay (`z-index`) — so the user saw the modal
  still open (content preserved, good) but **no visible reason it had not saved**.
- The composer backdrop/cancel discarded typed draft content silently.

## 2. Changes shipped

- **`useModal(open, onClose)` hook** (`components/Dashboard.tsx`): one small,
  dependency-free hook applied to all three overlays. On open it moves focus into
  the dialog, **traps Tab/Shift-Tab** within it, **dismisses on Escape**, **locks
  background scroll** (`body.overflow`), and **restores focus to the opener** on
  close. The latest `onClose` is held in a ref (updated in an effect, satisfying the
  `react-hooks/refs` rule) so the trap effect depends only on `open` and never
  steals focus on re-render.
- **Dialog semantics** added to the composer (`role="dialog" aria-modal
  aria-label="Compose signal"`) and schedule modal (`aria-label="Schedule
  publication"`). The mobile nav already had them; it now gets the behaviour too.
- **In-dialog error surfacing**: a `role="alert"` block now renders *inside* the
  composer and schedule modals, so a failed save is visible without dismissing the
  dialog. `openComposer` clears any stale `error`/`notice` first.
- **Dirty-discard guard**: closing the composer (backdrop, Cancel, X, or Escape)
  while it holds unsaved text prompts a `confirm()` — reusing the exact pattern the
  codebase already uses for account disconnect, not a new abstraction.
- **Submit feedback**: the Save button shows `Saving…` while the request is in
  flight (it was already `disabled` during `busy`, which is what prevents
  double-submit — that guard was already correct and was left intact).

## 3. Accessibility notes (WCAG 2.2 AA, modified surfaces only)

- Keyboard-only operation of all three dialogs: open, trap, Escape, restore —
  verified in Chromium E2E.
- Dialogs are labelled (`aria-label`), and error/status use `role="alert"` /
  `role="status"` (status alerts were already present in the content area).
- **Not claimed:** full AA conformance. Background content behind an open dialog is
  not `inert`/`aria-hidden` (the overlays are siblings of the whole app layout;
  inerting it safely needs a structural change deferred to the decomposition pass).
  The keyboard focus trap is in place; the screen-reader virtual-cursor escape is
  the documented residual gap.

## 4. Verification (actually executed this pass)

- `pnpm typecheck` — **0 errors**.
- `pnpm lint` — **0 errors, 4 warnings** (all pre-existing `window.location.href`;
  0 introduced — one new `react-hooks/refs` error was caught and fixed before commit).
- `pnpm build` — **PASS** (exit 0, full route tree rendered).
- `pnpm test:e2e` — **4/4 pass** in real Chromium: the 2 pre-existing regression
  specs (channels, media upload→rendition→isolation) plus 2 new specs in
  `tests/e2e/nav-composer.e2e.spec.ts`:
  - *mobile nav* — opens as a labelled dialog, Escape dismisses **and restores focus
    to the menu button**, selecting a view closes the overlay and navigates.
  - *composer* — preview reflects entered content; honest per-platform length feedback
    (`300 / 280` + "over limit" on X); a **failed save** (route aborted) keeps the
    modal open, shows the in-dialog error, and **preserves the typed title**; the
    real API then persists the draft (success notice + record visible in Studio).
- The isolated E2E webServer could not start while the operator's own `next dev` held
  Next's per-repo dev-server lock (even though the suite uses a different port, 3123,
  and a disposable DB). Reusing the running server was unsound — the suite's
  `global-setup` provisions an isolated DB + seeded admin the running server lacks —
  so the server was stopped **with explicit operator consent**, then the suite ran.

## 5. Remaining limitations / deferred

- **Architectural decomposition** (brief §01): `Dashboard.tsx` remains a single large
  component. Deferred as the highest-churn, no-user-value item; recommended as its
  own pass.
- **CSS consolidation** (§02): `app/globals.css` is still dense/near-minified; no
  dead-selector removal this pass.
- **Motion** (§03): no new motion; `prefers-reduced-motion` support already exists.
- **Full responsive audit** (§05): only the 390px mobile path (nav) was exercised in
  the browser this pass; 320/768/1024/1440/1920 were not swept.
- Background `inert` for open dialogs (see §3).

## 6. Recommended Pass 04

**Architectural decomposition of `Dashboard.tsx`**, sharply scoped: extract the three
overlays (`MobileNav`, `Composer`, `ScheduleModal`) and the `useModal` hook into
`components/shell/` and `components/editorial/` as the first, lowest-risk slice —
each already has a clean prop boundary now that behaviour lives in `useModal`. Verify
by keeping the 4-spec E2E suite green with zero markup/behaviour change. This unlocks
the background-`inert` a11y fix (a dialog component can own it) without touching the
monolith wholesale.
