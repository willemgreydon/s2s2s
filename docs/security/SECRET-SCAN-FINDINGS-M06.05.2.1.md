# Secret Scanning Findings Report — M06.05.2.1

**Date:** 2026-12-06
**Tool:** Gitleaks v8.21.2 (CI) / v8.30.1 (local reproduction)
**Branch:** security-m06.05.1
**CI Run:** 47667608005 (failed before this remediation)
**Scan mode:** `--no-git --redact` (filesystem scan, values redacted in output)

---

## Root Cause

The secret scanning step in CI runs **after** `npm run build`, which causes Next.js to generate
`.next/` artifacts containing internally-generated preview-mode signing and encryption keys.
Gitleaks' `generic-api-key` rule matches these key-shaped JSON values. All 8 CI findings were
in generated `.next/` build output, not in source-controlled files.

---

## CI Findings Classification (8 findings, all GENERATED ARTIFACT)

| # | Rule ID | File | Line | Classification | Remediation |
|---|---------|------|------|----------------|-------------|
| 1 | generic-api-key | `.next/cache/.rscinfo` | 1 | GENERATED ARTIFACT — Next.js RSC info cache | Excluded via `.gitleaks.toml` |
| 2 | generic-api-key | `.next/cache/.previewinfo` | 1 | GENERATED ARTIFACT — Next.js preview mode signing key | Excluded via `.gitleaks.toml` |
| 3 | generic-api-key | `.next/cache/.previewinfo` | 1 | GENERATED ARTIFACT — Next.js preview mode encryption key | Excluded via `.gitleaks.toml` |
| 4 | generic-api-key | `.next/server/preview-props.json` | 3 | GENERATED ARTIFACT — Next.js preview mode signing key | Excluded via `.gitleaks.toml` |
| 5 | generic-api-key | `.next/server/preview-props.json` | 4 | GENERATED ARTIFACT — Next.js preview mode encryption key | Excluded via `.gitleaks.toml` |
| 6 | generic-api-key | `.next/server/server-reference-manifest.json` | 4 | GENERATED ARTIFACT — Next.js server reference encryption key | Excluded via `.gitleaks.toml` |
| 7 | generic-api-key | `.next/prerender-manifest.json` | 234 | GENERATED ARTIFACT — Next.js preview mode signing key | Excluded via `.gitleaks.toml` |
| 8 | generic-api-key | `.next/prerender-manifest.json` | 235 | GENERATED ARTIFACT — Next.js preview mode encryption key | Excluded via `.gitleaks.toml` |

**No CONFIRMED SECRET findings. No tracked source file findings. No history findings.**

---

## Scan Scope Investigation

The CI workflow previously ran gitleaks after `npm run build`, making `.next/` present during scan.
The `.next/` directory is in `.gitignore` and contains no operator secrets — only Next.js-generated
internal keys used for preview mode and RSC encryption (not related to application secrets).

Tracked source files scanned without findings:
- `.env.example` — placeholder values only (`REPLACE_WITH_64_HEX_CHARACTERS`), not hex keys
- `docs/engineering/API.md` — documentation examples, no key-shaped values
- All `lib/server/`, `app/`, `components/`, `scripts/` — clean

---

## Remediation Applied

**Two-part fix (belt-and-suspenders):**

1. **`.gitleaks.toml` created** — explicit path exclusions for generated build artifacts:
   ```toml
   [allowlist]
     paths = ['''^\.next/''', '''^\.next-e2e/''']
   ```
   This ensures the scan remains clean even if step order changes in future.

2. **CI step reordered** — `Secret scanning (gitleaks)` moved to run **before** `Production build`
   in `.github/workflows/ci.yml`. Source files and installed packages (`node_modules/`) are
   scanned; no build artifacts exist at scan time.

**Blocking gate preserved:** the gitleaks step remains blocking (exit code 1 on any finding).

---

## Residual Risk

- **None for tracked source files:** All 8 findings were generated artifacts. No actual credential
  exposure occurred.
- **node_modules/ included in scan:** Third-party packages are scanned but contain no application
  secrets. This is intentional (supply-chain defense).
- **Gitleaks version pinned at v8.21.2 in CI:** Future rule additions may introduce new findings
  if the version is upgraded. Review findings before upgrading.
- **Meta granted-scope verification:** Carry-forward limitation from M06.05.1. Not a secret
  scanning issue.
