# s2s2s — Agent development contract

**Before implementing anything, read `docs/implementation/STATE.md` (current verified state + next task) and `docs/implementation/MASTER-PLAN.md` (the 15-phase roadmap). Record significant choices in `docs/implementation/DECISIONS.md`.** Development proceeds phase-by-phase; do not mark a phase complete without verifying its acceptance criteria.

Brand: `docs/brand/BRAND-FOUNDATION.md`. Architecture: `docs/engineering/ARCHITECTURE.md`. Production blockers: `docs/engineering/PRODUCTION-READINESS.md`.

- Publishing is **fail-closed**: real provider posting requires `PUBLISHING_ENABLED=true`, enforced in the worker loop and at the top of `executePublication`. Never weaken this gate.

- This is a live-publishing product. NEVER mark a post `published` without a trustworthy provider receipt. NEVER blindly retry an unknown external posting outcome.
- Preserve workspace isolation, approval gates, content rights and provider platform policies. Use documented official APIs; do not scrape or bypass.
- Default imported content to `draft`; auto scheduling requires global enable + per-post opt-in + explicit target account IDs.
- Keep OAuth tokens server-only, encrypted, and out of logs. Update official API versions after verifying current docs.
- Prefer small, focused file reads and changes. Run typecheck/tests and summarize evidence and limitations. Do not claim tests ran if packages unavailable.
- Prefer Sonnet for implementation/tests/refactors; reserve Opus High for architectural tradeoffs or difficult faults; Haiku for simple repetitive chores. Do not launch unnecessary subagents or scan entire repositories without need.
- Do not start public deployment until the production-readiness gates are explicitly addressed.
