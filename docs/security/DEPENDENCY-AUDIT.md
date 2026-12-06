# s2s2s — Dependency & Supply-Chain Security Audit

**Date:** 2026-12-06 (M06.05.1)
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

**Current status:** No automated secret scanner (gitleaks, truffleHog) runs in CI or as a pre-commit hook.

**Manual audit findings:**
- `.env.example` contains no real credentials — only placeholder `your-*` values and format documentation.
- No hardcoded API keys, tokens, or passwords found in source.
- CI uses a deterministic test key (`00`.repeat(32)) — clearly non-secret, never used outside CI.
- Git history: no evidence of accidentally committed real secrets.

**Recommendation:** Add `gitleaks` to CI for pre-commit and CI-time secret detection. Acceptable gap for current private phase; required before public launch or before live credentials are added to developer machines.

---

## Software Bill of Materials (SBOM)

No formal CycloneDX or SPDX SBOM is generated. Vercel records the git SHA and deployment ID with every production deployment as a lightweight substitute.

**Recommendation:** Add SBOM generation (`npm sbom --format=cyclonedx`) to the CI release workflow before public launch.

---

## Recommended CI Changes (applied this release)

1. `npm audit --audit-level=high` made **blocking** (removed `|| true`). Applies to high and critical findings.
2. Lock file updated with 2 patch-level fixes.

---

## Next Review

Before Phase 07 (live provider connection): re-run `npm audit`, verify 0 high+ findings, check for new Next.js CVEs.
