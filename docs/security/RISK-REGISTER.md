# s2s2s — Security Risk Register

**Version:** M06.05.1 — 2026-12-06. Maintained alongside the Threat Model.
**Format:** ID | Threat | Severity | Exploitability | Current mitigation | Evidence | Residual risk | Gate

---

## Active Risks

| ID | Threat | Severity | Exploitability | Mitigation | Evidence | Residual risk | Gate |
|----|--------|----------|----------------|------------|----------|---------------|------|
| R01 | No MFA on user accounts | **High** | Medium (requires phished credential) | Architecture extension points defined; documented blocker | `SECURITY.md §MFA`; `DECISIONS.md D13` | Accepted for private phase; reauth invalidation and session caps reduce window | Public launch |
| R02 | `script-src: unsafe-inline` in CSP | **Medium** | Low (no server-side HTML injection vector identified) | Enforced CSP; nonce pipeline is documented follow-up | `next.config.ts`; `SECURITY.md §Security headers`; D14 | No inline injection vector found; XSS risk if future code adds `innerHTML` | Public launch |
| R03 | Meta granted scopes not verified at connect | **Medium** | Low (no live OAuth yet) | `scope_verified=false`; Phase 07 must verify before publish | `oauth.ts:268`; `STATE.md §Provider carry-forward` | Publish gated; addressed in Phase 07 | Gate C (first provider connection) |
| R04 | Legacy v1 credential envelopes (no AAD) | **Low** | Low (requires DB access; legacy path, not new seals) | Flagged `legacy:true`; reauth recommended; v1 never produced | `vault.ts:96`; `CREDENTIAL-VAULT.md` | Will drain as accounts reauthorize; not a new-connection risk | None (passive drain) |
| R05 | No automated secret scanning in CI | **Medium** | Medium (commit accident possible) | No secrets in source; Vercel env var separation; manual discipline | `ci.yml`; audit of .env.example (no real values) | Residual: human error on future commits | Public launch |
| R06 | No SBOM / build provenance | **Low** | Low | Vercel records git SHA + deployment ID; npm ci lockfile | Vercel deployment metadata; `ci.yml` | Lightweight substitute acceptable for private phase | Public launch |
| R07 | No penetration test | **High** | N/A (not tested) | Automated security tests; threat model; code review | This document; `SECURITY-TEST-EVIDENCE.md` | Unknown unknowns | Public launch |
| R08 | Key material in environment (no HSM) | **Medium** | Low (requires Vercel account compromise) | Vercel production secret scoping; key never logged; backup documented | `CREDENTIAL-VAULT.md §Keys`; `loadServerEnv` validation | No HSM; Vercel secret protection as substitute | Gate B (live credential storage) |
| R09 | Provider deauth/data-deletion callbacks not implemented | **Medium** | Low (no live provider connections) | `needs_reauth` state transition on `invalid_grant` | `credentials.ts:119`; `PROVIDER-AUTHORIZATION.md` | Phase 07+ requirement; no live connections yet | Gate C |
| R10 | Worker uses same DB role as app | **Low** | Low (server-side only; no DB-level tenant isolation bypass beyond composite FKs) | Composite FK workspace isolation; `requirePermission` in app layer | `SECURITY.md §Workspace isolation` | RLS deferred (documented); revisit if per-tenant DB roles introduced | Public launch |

---

## Closed / Not Present

| ID | Threat | Disposition |
|----|--------|-------------|
| RC01 | Cross-workspace publication binding | Fixed — composite FKs (T1) |
| RC02 | OAuth state forgery / replay | Fixed (T16, T17, T21) |
| RC03 | Credential envelope substitution (AUTH-07) | Fixed — AAD context binding (T23) |
| RC04 | Publishing fail-closed bypass | Fixed — double gate (T34) |
| RC05 | Duplicate publication | Fixed — op_key dedup (T33) |
| RC06 | Malicious media DoS | Fixed — bounded ingestion (T37, T44) |
| RC07 | ffmpeg command injection | Fixed — explicit arg arrays, no shell (T43) |
| RC08 | npm audit: cross-spawn critical (Windows/tooling) | Fixed M06.05.1 — `npm audit fix` → 0 vulnerabilities |
| RC09 | npm audit: minimatch low | Fixed M06.05.1 — `npm audit fix` → 0 vulnerabilities |
| RC10 | CI audit gate non-blocking (`\|\| true`) | Fixed M06.05.1 — `\|\| true` removed from CI |

---

## Review Schedule

Risk register reviewed at every security milestone. Next review: M06.07 (Phase 07 — first live provider connection).
