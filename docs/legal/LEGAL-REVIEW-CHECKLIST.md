# Legal review checklist

Status key: ✅ done/verified · 🟡 operator approval needed · ⚖️ counsel review needed · ⬜ engineering follow-up

## Public surfaces
| Surface | Implemented | Verified (build/static/public) | Operator-approved | Deployed |
|---|---|---|---|---|
| /privacy | ✅ | ✅ static, no auth | 🟡 | ⬜ (see release report) |
| /terms | ✅ | ✅ | ⚖️ liability + jurisdiction | ⬜ |
| /imprint | ✅ | ✅ | 🟡 | ⬜ |
| /data-deletion | ✅ | ✅ | 🟡 | ⬜ |
| /support | ✅ | ✅ | 🟡 | ⬜ |

## Factual operator info (§02/§18)
✅ All eleven previously-outstanding fields resolved from the verified imprint and encoded
in `lib/shared/legal.ts` (name, trading name, representative, legal form, address, email,
phone, Firmenbuch no., court, GISA, VAT, trade authority, chamber). DSB authority verified.

## Verified implementation behaviour
✅ One essential cookie; no tracking; no object storage; EU DB region; AES-256-GCM tokens;
scrypt passwords; disconnect destroys local token + cancels jobs (no provider-side revoke);
publishing fail-closed; no Art. 22 automated decisions.

## Proposed operational policies (operator to accept) 🟡
- Retention criteria (no automated purge yet) as stated in privacy §9 / retention matrix.
- Single-mailbox subject-routed contact model; operator must monitor office@mitterbergerlab.at.
- Manual deletion process (no self-service delete button yet).

## Counsel review ⚖️
- Terms §8 liability/warranty limitation wording.
- Terms §10 jurisdiction clause enforceability vs. consumer protection.

## Engineering follow-up ⬜
- Automated per-category retention/purge.
- Platform deauthorization/deletion callback endpoint.
- Pre-authorization disclosure UI in the OAuth connect flow (LinkedIn consent pattern).
- Confirm/execute Vercel + Neon DPAs (§20); record subprocessor/DPF status.
- Optional German translation of /privacy + /imprint (not built; English is primary).

## External requirements log
| Requirement | Source | Verified | Status |
|---|---|---|---|
| GDPR Art. 12–14 transparency | eur-lex | 2026-11-29 | ✅ in /privacy |
| Austrian imprint § 5 ECG / § 14 UGB / § 63 GewO / § 25 MedienG | RIS | 2026-11-29 | ✅ in /imprint |
| Supervisory authority details | dsb.gv.at | 2026-11-29 | ✅ |
| LinkedIn API/marketing terms + data storage | linkedin.com/legal, learn.microsoft.com | 2026-11-29 | ✅ matrix; consent UI ⬜ |
| TKG/ePrivacy cookie consent | — | 2026-11-29 | ✅ no banner needed (essential-only) |

> These documents are generated engineering/compliance artefacts, **not** lawyer-reviewed
> legal advice. Items marked ⚖️ require a qualified Austrian lawyer before commercial release.
