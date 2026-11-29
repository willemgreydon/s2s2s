/**
 * Central, authoritative legal operator registry for S2S2S public legal surfaces
 * (privacy, terms, imprint, data-deletion, support).
 *
 * Source of truth for operator identity, contacts and policy revision metadata so
 * no page hard-codes these. VERIFIED facts only — all values below are taken from
 * the published Mitterberger:Lab imprint (https://www.mitterbergerlab.at/de/imprint)
 * and the actual deployed implementation.
 *
 * PUBLIC business information only. No secrets, env vars or credentials belong here
 * — this module is imported by server-rendered public pages and must stay safe to
 * ship to the crawlable surface.
 */

export const OPERATOR = {
  // — Identity (verified: Mitterberger:Lab imprint, FN 675809m) —
  registeredName: 'Claus Nisslmüller e.U.',
  tradingName: 'Mitterberger:Lab',
  legalRepresentative: 'Claus Rainer Nisslmüller',
  legalForm: 'Registered Austrian sole proprietorship (eingetragenes Einzelunternehmen, e.U.)',

  // — Address —
  address: {
    line1: 'Mitterbergerweg 6/EG/G02',
    postcode: '4040',
    city: 'Linz',
    country: 'Austria',
  },

  // — Contact (single verified business mailbox; subject-routed) —
  email: 'office@mitterbergerlab.at',
  phone: '+43 699 108 737 81',

  // — Austrian commercial / trade registration (verified) —
  commercialRegisterNumber: 'FN 675809m',
  commercialRegisterCourt: 'Landesgericht Linz',
  gisaNumber: '39439086',
  vatId: 'ATU83081317',
  tradeAuthority: 'Magistrat der Stadt Linz',
  chamberMembership: 'Wirtschaftskammer Oberösterreich',

  // — Web —
  companyWebsite: 'https://www.mitterbergerlab.at',
  companyImprint: 'https://www.mitterbergerlab.at/de/imprint',
} as const;

export const PRODUCT = {
  name: 'S2S2S',
  extendedName: 'signal2signal2signal',
  positioning: 'Social Media Operations Infrastructure',
  parentBrand: 'Mitterberger:Lab',
  origin: 'https://s2s2s.mitterbergerlab.at',
  oauthCallback: 'https://s2s2s.mitterbergerlab.at/api/oauth/callback',
} as const;

/** Competent supervisory authority (verified 2026-11-29 at https://www.dsb.gv.at/). */
export const SUPERVISORY_AUTHORITY = {
  name: 'Österreichische Datenschutzbehörde (Austrian Data Protection Authority)',
  address: 'Barichgasse 40-42, 1030 Wien, Austria',
  email: 'dsb@dsb.gv.at',
  phone: '+43 1 52 152-0',
  website: 'https://www.dsb.gv.at',
} as const;

/**
 * Policy revision metadata. Bump `revision` and `effective` on material changes.
 * Effective date is the real publication date — never backdated.
 */
export const POLICY = {
  revision: '2026-11-29',
  effective: '2026-11-29',
} as const;

/** Subject-routed mailto targets against the single verified mailbox (RFC-3986 encoded). */
export function mailto(subject: string): string {
  return `mailto:${OPERATOR.email}?subject=${encodeURIComponent(subject)}`;
}

export const MAIL_SUBJECTS = {
  privacy: 'S2S2S — Privacy Request',
  deletion: 'S2S2S — Data Deletion Request',
  support: 'S2S2S — Technical Support',
  security: 'S2S2S — Security Report',
} as const;

/** One-line postal address for inline rendering. */
export function postalLine(): string {
  const a = OPERATOR.address;
  return `${a.line1}, ${a.postcode} ${a.city}, ${a.country}`;
}
