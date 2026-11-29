> **SUPERSEDED (2026-11-29).** The operator is a registered Austrian sole
> proprietorship (Claus Nisslmüller e.U.), not a non-commercial individual. Use
> `LEGAL-OPERATOR-REGISTRY.md` and `lib/shared/legal.ts` as the source of truth.
> This file is kept for history only; its "non-commercial natural person" framing
> below is incorrect.

# Operator information template — legal pages (§15)

Copy-paste-ready. Fill each `DRAFT: …` value, then replace the `DRAFT` marker on
that line. **Do not remove a DRAFT marker until the value is verified.** Nothing
here is legal advice; items marked *(counsel)* require review by a qualified
lawyer before publication. No company details are fabricated — this operator is a
private, non-commercial natural person per `docs/legal/` Pass-03/04.

The eleven outstanding fields carried from `RELEASE-REPORT-PASS-04.md` §15 are
grouped below by nature.

## A. Factual operator information
- **Operator legal name** (natural person): `DRAFT: <full legal name>`
  → used in `app/privacy`, `app/terms`.
- **Operator status**: private, non-commercial individual (verified Pass-03). No
  company registration, VAT, or commercial register entry is claimed.
- **Postal address** (for the privacy notice / imprint): `DRAFT: <street, postcode, city, country>`

## B. Contact information
- **Primary / privacy contact email**: `DRAFT: <email>` → `app/privacy`, `app/terms`.
- **Support email**: `DRAFT: <email>` → `app/support`.
- **Data-deletion contact email**: `DRAFT: <email>` → `app/data-deletion`.
- **Security contact** (vuln reports): `DRAFT: <email>` → `app/support`.
  (A single address may serve several of the above; state that explicitly if so.)

## C. Technical / retention policies (factual — no counsel needed)
- **Infrastructure subprocessors** (already disclosed, EU-region): Vercel
  (hosting/CDN), Neon (PostgreSQL, EU `eu-central-1`), world4you (domain).
  → confirm this list is complete; add any analytics/email/storage processor
  actually in use. `DRAFT: <additional subprocessors, or "none">`
- **Object storage**: `DRAFT: <Neon object storage / Cloudflare R2 / none>` —
  reconcile with the deployed storage backend before listing.
- **Data retention**: `DRAFT: <retention period per data category>` (account data,
  OAuth tokens — encrypted, revocable, content, audit `events`).
- **DPA status for each subprocessor**: `DRAFT: <DPA in place / standard terms accepted>`.

## D. Applicable legal requirements (confirm; GDPR baseline)
- **Governing law & jurisdiction**: `DRAFT: <country/region, e.g. Austria>` → `app/terms`.
- **Statutory response window for data-subject requests**: GDPR baseline is **one
  month** (extendable by two under Art. 12(3)). Confirm the value published in
  `app/data-deletion`: `DRAFT: <1 month, or as confirmed>`.
- **Data-subject-rights scope** (privacy §11): the rights offered — access,
  rectification, erasure, restriction, portability, objection, complaint to a
  supervisory authority. Name the competent authority:
  `DRAFT: <supervisory authority, e.g. Austrian DSB>`.

## E. Matters requiring legal review *(counsel)*
- **Liability / warranty terms** (`app/terms`): `DRAFT (counsel): <limitation of
  liability and warranty disclaimer appropriate to a free, private, non-commercial service>`.
- **Jurisdiction/governing-law clause wording** *(counsel)* — the factual choice
  is in D; the enforceable clause text should be reviewed.

> Keep `PUBLISHING_ENABLED=false` and the private-operator posture until these are
> filled. None of the above claims counsel approval; sections E are unreviewed drafts.
