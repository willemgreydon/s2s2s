# s2s2s — Application Threat Model

**Version:** M06.05.1 — full application scope (Phases 02–06).
**Methodology:** STRIDE per threat area; OWASP ASVS V1–V14 alignment noted.
**Scope:** private production at `s2s2s.mitterbergerlab.at` — internet-accessible but owner-controlled, no public registration, no live provider credentials yet.
**Previous scope:** `THREAT-MODEL.md` v1 covered Phase 02 auth/session/workspace only.

---

## Trust Boundaries

| Boundary | Description | Enforcement |
|----------|-------------|-------------|
| **Browser ↔ Next.js** | Every mutation re-authenticates (session cookie) and re-authorizes (`requirePermission`). Client-side gates are UX only. | `sessionUser()` + `requirePermission()` on every server route |
| **Next.js ↔ Postgres** | App connects as one pooled role; isolation by scoped queries + composite FK constraints (no RLS — single pooled role; composite FKs enforce isolation under pooling). | workspace-scoped queries + `pubtarget_account_ws_fk`, `pubtarget_content_ws_fk` |
| **Worker ↔ Providers** | Publishing fail-closed (`PUBLISHING_ENABLED=true` required). Token decrypted in-process only at dispatch. | `assertPublishingEnabled()` at every real adapter; `openAccountToken()` narrow interface |
| **Worker ↔ Media store** | Canonical object only; re-hashes before serving; never raw fs path in provider calls. | `verifyAndMaterialize()` → temp file; re-hash preflight |
| **Reverse proxy ↔ App** | Forwarded IP trusted only with `TRUST_PROXY_HEADER=true`. | `requestSource()` in throttle |
| **App ↔ Meta/LinkedIn** | Server-to-server only; OAuth tokens never reach the browser; callback validates state digest. | `consumeTransaction()` state SHA-256 + provider binding |
| **App ↔ Object storage** | Signed, scoped, single-use capability URLs for provider delivery; re-hash on serve. | `lib/server/media/delivery.ts` signed grants |

---

## Threat Register

Ranked by residual impact × exploitability. Status is the current phase disposition.

### Identity, Authentication & Session

| # | Threat | STRIDE | Impact | Status |
|---|--------|--------|--------|--------|
| T1 | **Cross-workspace resource binding** — schedule publication binding WS-B account/content from WS-A | E | Brand credential misuse, wrong publication | **Fixed** — composite FKs `pubtarget_account_ws_fk` + `pubtarget_content_ws_fk`; tested in `isolation.integration.ts` |
| T2 | **Broken object/function-level authz** — authenticated WS-A member mutates WS-B, or VIEWER acts as EDITOR | E | Horizontal + vertical privilege escalation | **Fixed** — `requirePermission(user, workspace, perm)` on every mutation; tested |
| T3 | **Missing session revocation** — disabled user retains valid session | E | Persistent access post-offboarding | **Fixed** — `sessionUser()` checks `status='active'` + `password_changed_at` fence; full revocation on disable/password-change; tested |
| T4 | **Brute-force / credential stuffing** | T | Account compromise | **Fixed** — DB-backed throttle 5/15min → 15-min lock; account+source keyed; tested |
| T5 | **Session fixation** | E | Session hijack pre-login | **Fixed** — login destroys any presented token, issues fresh one |
| T6 | **CSRF on state-changing routes** | T | Unauthorized mutation | **Mitigated** — `assertSameOrigin()` exact Origin check (missing Origin rejected) + SameSite=Lax + JSON Content-Type + no state-changing GET; tested |
| T7 | **Loss of final workspace owner** | D | Ungovernable workspace | **Fixed** — last-owner guard in `setMemberRole`/`removeMember`; tested |
| T8 | **Weak password storage** | I | Offline cracking on DB disclosure | **Mitigated** — scrypt, salted, constant-time compare. Argon2id documented upgrade path (D13) |
| T9 | **Account enumeration** | I | Recon | **Mitigated** — single generic "Invalid credentials" response; password hash runs on valid accounts |
| T10 | **Clickjacking / mixed content** | T | UI redress, XSS escalation | **Mitigated** — CSP `frame-ancestors 'none'` + `X-Frame-Options: DENY` |
| T11 | **Session theft via transport/log** | I | Session hijack | **Fixed** — tokens HttpOnly/Secure(prod)/SameSite; sha256 at rest; never in URLs or logs |
| T12 | **Open redirect** | E | Phishing | **Not present** — redirects server-constructed from `APP_URL`; no user-controlled param |
| T13 | **Unsafe admin bootstrap** | E | Trivial takeover | **Fixed** — seed requires `ADMIN_EMAIL` + ≥16-char `ADMIN_PASSWORD`; refuses `REPLACE_*` |
| T14 | **Audit gaps** | R | Undetected abuse | **Mitigated** — structured `audit()` events; auth/session/membership/role captured |
| T15 | **No MFA** | T | Account compromise on internet-facing deployment | **Open** — documented blocker for public launch; not required for current private access-controlled phase |

### OAuth Authorization & Provider Credential Lifecycle

| # | Threat | STRIDE | Impact | Status |
|---|--------|--------|--------|--------|
| T16 | **OAuth state forgery / CSRF** — attacker injects their own authorization flow into the victim's callback | T/E | Credential binding to attacker's provider identity | **Fixed** — state is a 32-byte random value stored as SHA-256; `consumeTransaction` matches state + user + session + provider atomically; missing/wrong state → null |
| T17 | **OAuth authorization-code replay** — same `code` used twice | E | Double-binding; could bind same account twice | **Fixed** — `consumeTransaction` atomically transitions `pending→consumed`; a second call finds no matching `pending` row |
| T18 | **OAuth mix-up attack** — code issued for provider A exchanged at provider B's token endpoint | S/E | Token theft; identity confusion | **Fixed** — `provider` field bound to transaction at `startAuthorization`; `consumeTransaction` rejects callback if `providerFromCallback` ≠ `tx.provider` |
| T19 | **OAuth session hijack** — callback delivered to wrong user | E | Account binding to attacker | **Fixed** — `consumeTransaction` checks `session_hash` = sha256 of session token; wrong session → null |
| T20 | **Stale OAuth transaction** — old authorization URL replayed after expiry | E | Unexpected account binding after session expiry | **Fixed** — `expires_at = now() + 10min`; `consumeTransaction` checks `expires_at > now()` |
| T21 | **Concurrent callback race** — two simultaneous callbacks both try to consume the same state | E | Double account binding | **Fixed** — single `UPDATE … WHERE status='pending'` is atomic; at-most-one wins |
| T22 | **PKCE verifier interception** — PKCE verifier exposed in DB or logs | I | Authorization-code downgrade | **Fixed** — verifier stored sealed (AES-256-GCM v2 envelope in `pkce_verifier_enc`); never in plaintext; never logged. PKCE enabled per-provider where documented (currently none for Meta Unified Login per their spec) |
| T23 | **Credential envelope substitution (AUTH-07)** — copy a valid envelope into a different workspace/account row | I/E | Cross-workspace token access | **Fixed** — AAD includes `{workspaceId, provider, category, credentialId, accountId}`; mismatched context → GCM auth failure; tested in `vault.test.ts` (T23-specific test for AUTH-07) |
| T24 | **Key material disclosure** — `ENCRYPTION_KEY` exposed via env/log leak | I | All sealed credentials compromised | **Mitigated** — key is never logged; env validated as 64-hex at startup; previous keys managed via `ENCRYPTION_KEYS_PREVIOUS`; key rotation procedure documented. **Residual risk**: key lives in environment; Vercel secret protection in place but no HSM/KMS |
| T25 | **Refresh token race / CAS bypass** — concurrent refresh overwrites authoritative credential | I | Stale token persisted, credential corrupted | **Fixed** — `cred_version` CAS fence + refresh lease; LOCKED/STALE outcomes discard the losing rotation; tested in `provider-auth.integration.ts` |
| T26 | **Legacy v1 envelope exploitation** — v1 has no context binding | I | Cross-context token reuse (theoretical, requires DB access) | **Mitigated** — `openLegacyOrContext` flags `legacy:true`; lifecycle code prompts reauthorization; v1 never produced; residual until all legacy accounts reauthorize |
| T27 | **Requested scopes ≠ granted scopes (Meta)** — app assumes permissions it was not granted | E | Publishing failure or over-privileged assumption | **Open (documented carry-forward)** — `scope_verified=false` for Meta; `grantedScopes=[]`; mitigation: Phase 07 must verify granted permissions before each publish attempt. No publishing enabled yet |
| T28 | **Account reconnect substitution** — attacker reconnects a provider to swap the account identity | I/E | Publishing to wrong account | **Fixed** — `provider_account_id` immutability enforced by DB trigger; reconnect substitution rejected |
| T29 | **Provider deauthorization not handled** — provider revokes app access; app continues using stale token | D | Publishing failures, potential data exposure | **Mitigated** — `invalid_grant` → `needs_reauth`; `AUTHORIZATION_REQUIRED` target state; deauth callback endpoint is a documented Phase 07+ requirement |

### Content Domain & Publication Safety

| # | Threat | STRIDE | Impact | Status |
|---|--------|--------|--------|--------|
| T30 | **Content payload tampering after approval** — edit content post-approval and publish stale approval | T/I | Unapproved content published | **Fixed** — approval binds exact `(revision_id, variant_id)`; edit creates new revision; worker resolves from pinned revision; approval check is part of `claimDue` |
| T31 | **Asset digest mismatch** — corrupt or swapped media published | T | Wrong/malicious media published | **Fixed** — `publication_targets` pins `revision_assets` digests; worker re-hashes canonical object; `ASSET_INTEGRITY_FAILED` blocks with zero provider calls |
| T32 | **Unapproved-content scheduling bypass** — schedule without approval | E | Unapproved content published | **Fixed** — `runnable_binding` CHECK on `publication_targets`; `claimDue` checks approval; tested |
| T33 | **Duplicate publication** — same target published twice | E/D | Duplicate post on provider | **Fixed** — durable `op_key` deduplication; `publication_receipts` append-only; `executed/unknown` → `needs_reconcile`, never blind-replay |
| T34 | **Publishing kill-switch bypass** — circumventing `PUBLISHING_ENABLED` | E | Unauthorized live posting | **Fixed** — gate checked twice: worker `deps.enabled` flag + `assertPublishingEnabled()` at every real adapter network boundary; tested in `publishing.test.ts` |
| T35 | **Stale lease exploitation** — attacker or bug claims an expired lease | E | Double execution of publication | **Fixed** — `claimDue` uses `SELECT … FOR UPDATE SKIP LOCKED` + minted `lease_token`; every authoritative write fenced on `(lease_owner, lease_token, status='publishing')` |
| T36 | **Publication cancellation race** — cancel arrives during dispatch | D | Partial state | **Fixed** — `cancelPublication` sets `cancel_requested_at`; worker checks this before dispatch; cancel endpoint requires `publications.cancel` permission |

### Media Ingestion, Storage & Delivery

| # | Threat | STRIDE | Impact | Status |
|---|--------|--------|--------|--------|
| T37 | **Malicious media payload** — upload a polyglot, zip bomb, or oversized file | D/S | DoS; storage exhaustion; parser confusion | **Fixed** — `IMAGE_LIMITS` bounds (dimensions, file size); byte-driven `inspectImage`/`inspectVideo` (not MIME extension); sharp/ffprobe parse headers; rejected inputs never stored |
| T38 | **Path traversal in object store** — craft a storage key to escape the workspace bucket | E | Cross-workspace read/write | **Fixed** — object keys are content-addressed SHA-256 hashes; no user-controlled path component; `LOCAL_MEDIA_PATH` base prefix enforced |
| T39 | **Unauthorized media access** — read another workspace's media | E | Privacy breach | **Fixed** — `/api/media/[id]` requires `content.read` + workspace membership; `/api/public/media/[id]` requires signed capability grant bound to object + publication + account |
| T40 | **Provider delivery signed-URL abuse** — reuse a signed URL after publication ends | E | Unauthorized media access | **Fixed** — signed capability is single-use and bound to `(object_id, publication_id, account_id)`; re-hash on serve; server never stores the signed URL |
| T41 | **SSRF via media source URL** — import triggers server-side fetch of attacker-controlled URL | S | Internal service probing | **Mitigated** — importer reads from local inbox folders, not arbitrary URLs; no server-side fetch of user-supplied URLs in current implementation |
| T42 | **GC race — object deleted mid-publication** | D | Missing canonical object at dispatch | **Fixed** — two-stage tombstone→sweep with 24h grace; `verifyAndMaterialize` re-hashes before materializing; GC is OFF by default (`MEDIA_GC_ENABLED=true`) |
| T43 | **ffmpeg command injection via media filename** | S | Server-side command execution | **Fixed** — explicit argument arrays (no shell string interpolation); `-nostdin`; `-protocol_whitelist file`; source streamed to temp file (no filename passed to ffmpeg) |
| T44 | **Image dimension / EXIF-based DoS** — decompression bomb via crafted image | D | Worker DoS | **Fixed** — sharp is bounded (dimension limits before decode); EXIF stripped on output; inspectImage enforces limits before accepting |
| T45 | **Cross-workspace object reference** — `revision_assets` FK to another workspace's object | E | Publishing wrong workspace's media | **Fixed** — composite FK `(workspace_id, object_id)` on `media_objects`; enforced at DB level; tested in `media-e2e.integration.ts` |

### Infrastructure, CI/CD & Supply Chain

| # | Threat | STRIDE | Impact | Status |
|---|--------|--------|--------|--------|
| T46 | **Dependency compromise** — malicious or vulnerable transitive dependency | T/S | Arbitrary code execution in app or build | **Partially mitigated** — `npm ci` lockfile-enforced install; `npm audit` in CI. **Finding M06.05.1-DEP-01**: critical cross-spawn (Windows-only, eslint tooling) + low minimatch — both fixed by `npm audit fix` this release. No runtime dependency CVEs. Automated secret scanning not in CI |
| T47 | **Secret leakage in source or CI logs** | I | Key / token compromise | **Mitigated** — no secrets in source; CI uses a deterministic non-secret test key; Vercel manages production env vars. **Residual**: no automated secret scanner (gitleaks/truffleHog) in CI |
| T48 | **GitHub Actions privilege escalation** | E | Supply chain takeover via CI | **Mitigated** — `permissions: contents: read` (least privilege) on the CI workflow; no write/deploy permissions; `npm ci` lockfile install; `actions/checkout@v4` and `actions/setup-node@v4` pinned by tag |
| T49 | **Build provenance / SBOM gap** | — | Cannot verify what shipped | **Open** — no SLSA provenance or SBOM generation currently; Vercel records git SHA and deployment ID as a lightweight substitute |
| T50 | **Vercel environment secret exposure** — env var leakage to preview deployments | I | Production key exposure in preview | **Mitigated** — Vercel production env vars are scoped to Production environment; `ENCRYPTION_KEY` and DB credentials not shared with preview by default. Owner must verify in Vercel dashboard |
| T51 | **npm audit gate non-blocking** | — | Known CVEs shipped | **Fixed (M06.05.1)** — CI `npm audit` gate changed from `--audit-level=high \|\| true` to `--audit-level=high` (blocking on high+); critical finding fixed in lockfile |

---

## Security Header Inventory

| Header | Value | Status |
|--------|-------|--------|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'` | **Enforced** — `unsafe-inline` on `script-src` is a staged gap (no nonce pipeline yet, D14) |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (production only) | Enforced |
| `X-Content-Type-Options` | `nosniff` | Enforced |
| `X-Frame-Options` | `DENY` | Enforced |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Enforced |
| `Permissions-Policy` | camera=(), microphone=(), geolocation=() | Enforced |

---

## Residual Risk Summary

| Risk | Severity | Condition for acceptance |
|------|----------|--------------------------|
| `unsafe-inline` on `script-src` | Medium | Nonce pipeline is the documented follow-up (D14); no dynamic HTML injection vector found |
| No MFA | High | Accepted for private access-controlled phase only; **required blocker before public launch** |
| Meta granted scopes not verified at connect | Medium | Documented carry-forward; addressed in Phase 07; publishing not enabled |
| Legacy v1 envelopes remain | Low | Flagged for reauth; never produced; will drain as accounts reauthorize |
| No secret scanning in CI | Medium | No secrets found in source; manual discipline is current control |
| No SBOM / provenance | Low | Vercel SHA + deployment ID as substitute; acceptable for private phase |
| No penetration test | High | Required before public launch |
