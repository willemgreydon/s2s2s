# Release report — Legal finalization & privacy engineering

Date: 2026-11-29 · Branch: `experience-upgrade` · Publishing: `PUBLISHING_ENABLED=false` (unchanged)

Primary success condition: a complete, accurate, operator-grounded, publicly accessible
privacy policy at https://s2s2s.mitterbergerlab.at/privacy, grounded in the actual
implementation. **Code: done and verified. Deployment: pending operator action (below).**

## 1. Legal operator information
All eleven previously-outstanding fields resolved from the verified Mitterberger:Lab
imprint and encoded once in `lib/shared/legal.ts` (mirrored in
`docs/legal/LEGAL-OPERATOR-REGISTRY.md`).

- **Verified:** registered name (Claus Nisslmüller e.U.), trading name (Mitterberger:Lab),
  representative, legal form (e.U.), address (Mitterbergerweg 6/EG/G02, 4040 Linz, AT),
  email (office@mitterbergerlab.at), phone, FN 675809m, Landesgericht Linz, GISA 39439086,
  VAT ATU83081317, trade authority, chamber. Supervisory authority (Austrian DSB) verified
  at dsb.gv.at.
- **Correction:** prior passes wrongly classified the operator as a *non-commercial private
  individual*. It is a **registered sole proprietorship**. `OPERATOR-INFO-TEMPLATE.md` marked
  superseded.
- **Not claimed (per instruction):** active trade status, independent incorporation, a DPO.
- **Unverified / operator to confirm:** executed DPAs with Vercel/Neon (public DPAs exist,
  not confirmed executed); concrete provider backup-retention window.

## 2. Privacy policy
Rewritten at `app/privacy/page.tsx` — 15 sections (Art. 12–14 GDPR), effective 2026-11-29,
TOC + anchors + print styles. Every claim grounded in code:
- One essential cookie (`s2s2s_session`); no tracking; no consent banner.
- No object storage provisioned; media on app host; EU DB region (Frankfurt).
- AES-256-GCM tokens server-only; scrypt passwords; MFA not operational; no E2E (server
  decrypts to publish) — all disclosed honestly.
- LinkedIn Personal scopes `openid profile w_member_social` disclosed exactly; Community
  gated (cannot initiate OAuth); no DMs/contacts/followers/analytics.
- No Art. 22 automated decision-making.
- Legal bases mapped per activity (not every basis to everything); OAuth ≠ GDPR consent.
- **Remaining blocker:** none factual. Terms liability/jurisdiction clauses await counsel
  (do not block the privacy policy per §18).
- **Deployment URL/status:** https://s2s2s.mitterbergerlab.at/privacy — not yet deployed
  from this branch (see §7).

## 3. Legal surfaces
| Surface | Implemented | Verified (build/static/public) | Operator-approved | Deployed |
|---|---|---|---|---|
| /privacy | ✅ | ✅ | pending | pending |
| /terms | ✅ | ✅ | counsel (liability/jurisdiction) | pending |
| /imprint | ✅ (new) | ✅ | pending | pending |
| /data-deletion | ✅ | ✅ | pending | pending |
| /support | ✅ | ✅ | pending | pending |

All five render as **static** routes with **no auth/redirect**; footer links to all five.

## 4. LinkedIn readiness
- Consumer (Personal) API privacy requirements: scopes, purpose, storage, retention,
  withdrawal, deletion all disclosed (privacy §5, `LINKEDIN-COMPLIANCE-MATRIX.md`).
- Community Management: privacy terms documented; **remains gated** (`implState:
  ACCESS_REVIEW_REQUIRED`; `startAuthorization` refuses it).
- Consent: pre-authorization disclosure UI in the connect flow is a **follow-up** (OAuth
  consent screen alone not treated as sufficient).
- Retention/deletion: generic process live; LinkedIn per-category deadlines documented,
  to be wired in once the integration is live.
- Disconnect/deletion behaviour: verified by test (below).
- **Remaining approval dependency:** LinkedIn Community Management API review; consent UI.

## 5. Operator input required (minimal, consolidated)
Only items not derivable from the imprint/repo/authoritative docs:
1. Approve the proposed operational policies (retention criteria, single-mailbox contact
   model, manual deletion process) — privacy §9, data-deletion.
2. Confirm/execute Vercel + Neon DPAs; record current subprocessor/DPF status.
3. Counsel review of Terms §8 (liability) and §10 (jurisdiction).
4. Confirm office@mitterbergerlab.at is monitored for all subject-routed requests.
5. Decide whether a German translation of /privacy + /imprint is required (not built).

## 6. Technical verification
- `npm run typecheck` — **0 errors**.
- `npm run lint` — **0 errors** (4 pre-existing warnings in Dashboard/LoginForm, none new).
- `npm run build` — **PASS**, 30 routes incl. new `/imprint`; legal pages static (○), public.
- Disconnect regression (`tests/connections-disconnect.integration.ts`) — **2/2 pass**
  against disposable Postgres (:55406 `s2s2s_fresh`): token overwritten to `revoked`,
  scheduled jobs canceled, published receipts preserved, unknown account rejected.
- Placeholder/secret scan — no `TO BE VERIFIED` leakage; no secret literals.
- mailto links RFC-3986 encoded (em dash `%E2%80%94`).

## 7. Deployment status & remaining security blockers
- **Not deployed by this pass.** Per §21/§23 the app's production security gates
  (production-owner bootstrap, test-account disablement, Vercel account authorization,
  DB security gates — see Pass-04/05 reports) are **unresolved operator dependencies**,
  and `PUBLISHING_ENABLED` stays `false`. Legal page changes must not make the operational
  app publicly reachable before those gates pass.
- The Vercel project was not reachably writable from this environment in prior passes
  (Pass-05 obs: `.vercel/project.json` possibly stale). Deployment is therefore an operator
  action.

### Exact manual actions to publish the legal pages
1. Merge/deploy `experience-upgrade` to the Vercel project for `s2s2s.mitterbergerlab.at`
   (presentational + legal only; no server/gate changes). Do **not** create a duplicate
   Vercel project; do not merge unrelated security-gated changes just to publish legal.
2. Keep `PUBLISHING_ENABLED=false`.
3. After deploy, verify each live URL returns 200 without auth: `/privacy`, `/terms`,
   `/imprint`, `/data-deletion`, `/support`.
4. Confirm the live `/privacy` shows the verified operator block and effective date.

## 8. Commits
See git log on `experience-upgrade` (SHA recorded in the final hand-back message).
