# Legal operator registry

**Source of truth:** `lib/shared/legal.ts` (typed, imported by every public legal page).
This document is the human-readable mirror. All values are **verified** against the
published Mitterberger:Lab imprint (https://www.mitterbergerlab.at/de/imprint) and the
authoritative information supplied by the operator on 2026-11-29.

> Correction vs. Pass-03/04: those passes classified the operator as a *private,
> non-commercial individual with no company registration*. That was **wrong**. The
> operator is a **registered Austrian sole proprietorship** (e.U.) with a Firmenbuch
> entry, GISA number and VAT ID. The template in `OPERATOR-INFO-TEMPLATE.md` is
> superseded by this registry.

## Operator (data controller)
| Field | Value |
|---|---|
| Registered name | Claus Nisslmüller e.U. |
| Trading name | Mitterberger:Lab |
| Owner / legal representative | Claus Rainer Nisslmüller |
| Legal form | Registered Austrian sole proprietorship (eingetragenes Einzelunternehmen, e.U.) |
| Address | Mitterbergerweg 6/EG/G02, 4040 Linz, Austria |
| Email (single routed mailbox) | office@mitterbergerlab.at |
| Telephone | +43 699 108 737 81 |
| Commercial register no. | FN 675809m |
| Commercial register court | Landesgericht Linz |
| GISA number | 39439086 |
| VAT ID | ATU83081317 |
| Trade authority | Magistrat der Stadt Linz |
| Chamber membership | Wirtschaftskammer Oberösterreich |
| Company website | https://www.mitterbergerlab.at |
| Product origin | https://s2s2s.mitterbergerlab.at |
| OAuth callback | https://s2s2s.mitterbergerlab.at/api/oauth/callback |

## Contact routing (subject-based, one mailbox)
| Purpose | Subject |
|---|---|
| Privacy / data-subject rights | S2S2S — Privacy Request |
| Data / account / workspace deletion | S2S2S — Data Deletion Request |
| Technical support, OAuth issues, general | S2S2S — Technical Support |
| Security vulnerability reports | S2S2S — Security Report |

The operator **must maintain and monitor** office@mitterbergerlab.at for all of the above.
No separate privacy@/security@/support@ addresses are configured; do not invent them.

## Supervisory authority (verified 2026-11-29 at https://www.dsb.gv.at/)
Österreichische Datenschutzbehörde · Barichgasse 40-42, 1030 Wien, Austria ·
dsb@dsb.gv.at · +43 1 52 152-0 · https://www.dsb.gv.at

## Policy revision
Effective / revision: **2026-11-29** (see `POLICY` in `lib/shared/legal.ts`). Not backdated.

## Status separation (per operator instruction)
- **Verified factual** — all identity/registration fields above (from the imprint).
- **Not claimed** — active trading status is registration-independent and is *not*
  asserted anywhere; S2S2S is not represented as independently incorporated; no DPO
  is appointed (and none is claimed).
