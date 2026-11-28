# Release Checklist

State of the production baseline as of 2026-11-28. Boxes are checked only where verified
in this session.

## Quality gates (verified locally this session)

- [x] `npm run typecheck` — 0 errors
- [x] `npm run lint` — 0 errors (4 pre-existing warnings: `window.location.href` nav in Dashboard/LoginForm)
- [x] `npm test` — 60 unit (59 pass, 1 env-gated S3 skip)
- [x] `npm run build` — PASS, 31 routes (new static: `/`, `/privacy`, `/terms`, `/data-deletion`, `/support`)
- [ ] `npm run test:integration` — **not re-run** (needs live Postgres; no DB running this session; changes are presentational + docs)
- [ ] `npm run test:e2e` — **not re-run** (same reason)

## Public surface (done this session)

- [x] `/` public landing (replaces the old redirect to `/app`), brand-consistent, indexable
- [x] `/privacy`, `/terms`, `/data-deletion`, `/support` created (DRAFT)
- [x] `/login` and `/app` unchanged; login still redirects to `/app`
- [x] Secret hygiene: `.env.local` gitignored and untracked

## Release blockers (require owner/external action)

1. **Legal operator identity** — privacy/terms/data-deletion/support are DRAFT with
   `[TO BE VERIFIED]` placeholders (operator legal name, entity, address, support/privacy/
   security/deletion contact emails, subprocessor list, governing law, retention windows).
   Verify and remove draft markers before public/portal use.
2. **Managed Postgres** for production (`DATABASE_URL`) — provisioning + possible cost.
3. **Private S3-compatible storage** (`MEDIA_STORAGE_BACKEND=s3`) — local is refused in prod.
4. **Persistent worker host** for `worker/index.ts` before any publishing.
5. **Provider apps + credentials + approvals** — Meta (FB+IG), LinkedIn; none configured.
6. **MFA** — documented blocker before internet-facing production (`docs/security/SECURITY.md`).
7. **Automated data-deletion callback endpoint** — not implemented (noted on `/data-deletion`).
8. **DNS** for `s2s2s.mitterbergerlab.at` — see `DOMAIN-AND-DNS.md` (not created this session).

## Safe-to-deploy now (restricted mode)

The Next.js web app can deploy to Vercel with `PUBLISHING_ENABLED=false` and no provider
credentials: public pages + authenticated UI, no live posting, no background worker. This
is the recommended first production step while blockers 2–8 are resolved.

## Do-not

- Do not set `PUBLISHING_ENABLED=true` without verified provider config + owner authorization.
- Do not force-push, reset, or bypass branch protection.
- Do not provision paid infrastructure without approval.
- Do not publish real social content during infrastructure testing.
