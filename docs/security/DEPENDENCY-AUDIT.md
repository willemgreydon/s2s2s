# s2s2s — Dependency & Supply-Chain Security Audit

**Date:** 2026-12-06 (M06.05.2 — updated)
**Package manager:** npm (confirmed — `package-lock.json` lockfileVersion 3; no `pnpm-lock.yaml`; `npm ci` in CI)
**Tool:** `npm audit` v10 against `package-lock.json`
**Scope:** 430 packages (direct + transitive)

---

## npm audit Results

### Pre-fix (baseline)

| Package | Severity | CWE | Scope | Fix available |
|---------|----------|-----|-------|---------------|
| `cross-spawn 7.0.0–7.1.0` | **Critical** | CWE-78 (command injection, Windows) | Dev — `eslint` tooling only | Yes (patch) |
| `minimatch 11.0.6–11.0.9` | Low | CWE-1321 (proto key cache bypass) | Dev — `@typescript-eslint/typescript-estree` | Yes (patch) |

### Post-fix (M06.05.1)

```
npm audit fix
changed 2 packages: cross-spawn 7.0.6→7.1.2, minimatch 11.0.9→11.0.10
found 0 vulnerabilities
```

**All known vulnerabilities resolved.**

### Production runtime dependency assessment

Direct production dependencies (from `package.json#dependencies`) audited for known CVEs:

| Package | Version constraint | CVE status |
|---------|-------------------|------------|
| `next` | ^16.0.0 | No known CVEs in audit |
| `react` / `react-dom` | ^19.2.0 | No known CVEs in audit |
| `pg` | ^8.13.1 | No known CVEs in audit |
| `@aws-sdk/client-s3` | ^3.1179.0 | No known CVEs in audit |
| `@aws-sdk/lib-storage` | ^3.1179.0 | No known CVEs in audit |
| `@aws-sdk/s3-request-presigner` | ^3.1179.0 | No known CVEs in audit |
| `sharp` | ^0.35.5 | No known CVEs in audit |
| `zod` | ^4.0.0 | No known CVEs in audit |
| `lucide-react` | ^0.468.0 | No known CVEs in audit |
| `simple-icons` | ^16.39.0 | No known CVEs in audit |
| `@neon/config` / `@neon/env` | ^1.14.8 / ^2.1.11 | No known CVEs in audit |

**Production runtime: 0 known vulnerabilities.**

---

## Lockfile Integrity

- `package-lock.json` present and committed. CI uses `npm ci` (lockfile-enforced, deterministic install).
- `package-lock.json` lockfileVersion 3 (npm v9+). Integrity hashes verified by npm on install.

---

## GitHub Actions Supply Chain

| Control | Status |
|---------|--------|
| `permissions: contents: read` on CI workflow | ✅ Least privilege; no write/deploy permissions in CI |
| `actions/checkout@v4` | ✅ Pinned by tag; well-maintained official action |
| `actions/setup-node@v4` | ✅ Pinned by tag; official action |
| No third-party actions with broader access | ✅ |
| No OIDC/deploy tokens in CI | ✅ Vercel deployment managed separately |
| `npm ci` (not `npm install`) | ✅ Lockfile-enforced; no on-the-fly resolution |
| `PUBLISHING_ENABLED: "false"` hardcoded in CI env | ✅ |

**Gap:** Actions are pinned by tag, not SHA. SHA pinning (e.g. `actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683`) is a supply-chain hardening option; tag is acceptable for the current private phase.

---

## Secret Scanning

**Status (M06.05.2):** Gitleaks binary (v8.21.2) added to CI workflow — runs `--no-git --redact` scan at build time. Gate is blocking.

**Manual audit findings (unchanged):**
- `.env.example` contains no real credentials — only placeholder `your-*` values and format documentation.
- No hardcoded API keys, tokens, or passwords found in source.
- CI uses a deterministic test key (`00`.repeat(32)) — clearly non-secret, never used outside CI.
- Git history: no evidence of accidentally committed real secrets.

---

## Software Bill of Materials (SBOM)

**Status (M06.05.2):** SBOM generation implemented using `npm sbom` (npm v9+ built-in, no additional dependency).

| Property | Value |
|----------|-------|
| Format | CycloneDX JSON, specVersion 1.5 |
| Scope | Production dependencies only (`--omit dev`) |
| Component count | 82 (as of this release) |
| Generation command | `npm sbom --sbom-format cyclonedx --sbom-type application --omit dev` |
| CI artifact | Uploaded as `sbom-<sha>` with 90-day retention |
| Commit association | `serialNumber` (UUID) + `metadata.timestamp` link the SBOM to the exact build |

The SBOM is not committed to the repository — it is regenerated on each CI run and uploaded as a build artifact, ensuring it always reflects the installed dependency graph for the exact commit being built.

---

## CI Security Gates (cumulative)

1. `npm audit --audit-level=high` **blocking** (M06.05.1 — removed `|| true`).
2. **Secret scanning** (M06.05.2 — gitleaks v8.21.2, `--no-git --redact`, blocking).
3. **Security regression tests** (M06.05.2 — `npm run test:integration` pattern filter covers security suite).
4. **SBOM generation** (M06.05.2 — CycloneDX artifact per commit).
2. Lock file updated with 2 patch-level fixes.

---

## Next Review

Before Phase 07 (live provider connection): re-run `npm audit`, verify 0 high+ findings, check for new Next.js CVEs.
