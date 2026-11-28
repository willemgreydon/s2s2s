# S2S2S — Release Execution Report, Pass 02 (2026-11-28)

Restricted production deployment of the **public verification surface**. Operational
publishing remains fail-closed and off. This report records what was actually executed
and verified — not a plan.

> A successful deployment of the public verification surface is **not** full operational
> readiness. Live publishing, scheduling, the worker, the folder importer and durable
> media storage are deliberately disabled/absent (see Infrastructure roadmap).

## 1. Source control

| Item | Value |
|---|---|
| Repository | `https://github.com/willemgreydon/s2s2s` |
| GitHub account | `willemgreydon` (active) |
| Development branch | `experience-upgrade` |
| Production branch | `main` (not merged in this pass — see note) |
| Pushed HEAD (local == remote) | `0089c0ead97d0b14479c6de4decc029cd31dcbe1` |
| Push status | ✅ pushed, remote SHA verified equal |
| Pull request | none opened (branch pushed; PR optional — no CI workflow configured on remote) |
| CI status | none configured in the repo (no `.github/workflows`); quality gates run locally — see §4 |

Commits added this pass (atomic):

```
0089c0e chore(release): prepare restricted production release
cdb1e26 docs(deploy): establish production and integration readiness documentation
5ef9540 feat(web): establish public application and developer verification surfaces
7233231 feat(ux): finalize experience upgrade improvements
```

**Note on `main`:** the task authorized merging to production branch "when quality gates
and repository policies permit." Production is deployed directly from the verified
`experience-upgrade` tree via the Vercel CLI (not via git integration), so a `main` merge
is **not required** for this restricted release. Merging `experience-upgrade → main`
remains a clean, low-risk follow-up and is left to the operator (no branch-protection or
CI gate exists to satisfy).

## 2. Vercel deployment

| Item | Value |
|---|---|
| Vercel account (auth) | `clausnisslmueller` (hobby) |
| Owning scope | team **`willemgreydons-projects`** (Pro) — `team_aNz2G8bvNxNs8osmgPXMr7nH` |
| Project | **s2s2s** |
| Project ID | `prj_xuaqju6upMtiJ4svXVZcdVmQEuhu` |
| Framework / root / Node | Next.js 16 / `.` / 26.x |
| Preview deployment | `https://s2s2s-cwmx65egu-willemgreydons-projects.vercel.app` (Ready) |
| **Production deployment** | `https://s2s2s-kfen66e9n-willemgreydons-projects.vercel.app` (Ready) |
| **Production alias** | **`https://s2s2s.vercel.app`** |
| HTTPS | ✅ valid (Vercel-managed TLS) |
| Deployed commit | `0089c0e` (clean working tree at deploy time) |

**Discrepancy resolved:** the project already existed (created 2h before this pass, one
manual CLI production deploy of the *old* state). It lives under the **Pro team**, not the
personal `clausnisslmueller` account the brief named. No duplicate was created; the local
repo was linked to the existing project. Deploys are CLI-driven; the GitHub repo is **not**
git-integrated into Vercel (no auto-deploy on push) — intentional for a restricted release.

### Environment variables set (non-secret, restricted mode)

| Name | Value | Targets | Why |
|---|---|---|---|
| `PUBLISHING_ENABLED` | `false` | production, preview, development | Fail-closed gate (`lib/server/env.ts`: `=== 'true'`). Explicit even though unset already disables. |
| `SESSION_COOKIE_SECURE` | `true` | production, preview | `loadServerEnv()` **throws in prod** unless this is `true`. |
| `APP_URL` | `https://s2s2s.vercel.app` | production, preview | Required (`z.string().url()`); drives OAuth redirect + origin allow-list. Must equal serving origin. |

Not set (deliberately): `DATABASE_URL`, `ENCRYPTION_KEY`, provider client IDs/secrets,
S3 creds. No database/storage/worker infra is provisioned in this pass.

## 3. Verified runtime behavior (production, `https://s2s2s.vercel.app`)

| Route | Status | Expected? |
|---|---|---|
| `/` | 200 (public landing, "Everything is a signal") | ✅ public |
| `/privacy` | 200 (draft, markers intact) | ✅ public |
| `/terms` | 200 | ✅ public |
| `/data-deletion` | 200 | ✅ public |
| `/support` | 200 | ✅ public |
| `/login` | 200 | ✅ public |
| `/app` | 307 → `/login` | ✅ protected (no session) |
| `/api/health` | 503 | ✅ fail-closed (no DB) |

- Public pages are **statically prerendered** (build output `○`) — they render with no
  database. Dynamic routes (`/app`, `/login`, `/api/*`) are server-rendered on demand and
  degrade closed without a DB. Missing operational infra does **not** break the public
  surface and does **not** expose private data (protected routes redirect / 503).
- Deployment protection: **production is public** (no Vercel SSO wall); **preview** carries
  `vercel_authentication` (anonymous 302 to SSO) — verified via authenticated bypass.
- Drafts are clearly labeled and **not** removed to satisfy provider verification.

## 4. Quality gates (local, this pass)

| Gate | Result |
|---|---|
| Typecheck (`tsc --noEmit`) | ✅ 0 errors |
| Lint (`eslint .`) | ✅ 0 errors, 4 pre-existing warnings (`window.location.href` in Dashboard/LoginForm) |
| Unit tests (`tsx --test`) | ✅ 59 passed, 1 skipped (S3 env-gated) |
| Production build (`next build`) | ✅ exit 0, 32 routes |
| Integration tests (`test:integration`) | ⛔ **blocked** — see §6 |
| E2E (Playwright) | ⛔ **blocked** — see §6 |

## 5. Custom domain — `s2s2s.mitterbergerlab.at`

- **Attached** to the Vercel project (authorized, Vercel-side).
- **Not live** — currently `NXDOMAIN`. The zone `mitterbergerlab.at` is registered at a
  third-party registrar (**world4you.at**, nameservers `ns1/ns2.world4you.at`), so Vercel
  does **not** manage DNS. An external DNS record is required — **outside this pass's
  authorization.**

**Exact record to add at world4you** (then run `vercel domains verify s2s2s.mitterbergerlab.at --scope willemgreydons-projects`):

| Option | Type | Host / Name | Value |
|---|---|---|---|
| A (Vercel-recommended) | `A` | `s2s2s` (`s2s2s.mitterbergerlab.at`) | `76.76.21.21` |
| CNAME (matches sibling subdomains) | `CNAME` | `s2s2s` | `cname.vercel-dns.com` |

Verification: automatic once the record propagates; Vercel issues the TLS cert. After the
domain is live, **update `APP_URL` → `https://s2s2s.mitterbergerlab.at`** and re-register
OAuth redirect URIs. Until then, continue using `https://s2s2s.vercel.app`.

## 6. Remaining infrastructure blockers

| Capability | Status | Exact blocker |
|---|---|---|
| Integration tests | blocked | Needs a provisioned Postgres. `docker-compose.yml` maps PG to `127.0.0.1:5434`, but the **Docker daemon is not running** and cannot be started non-interactively. Port 55406 has a *foreign* Postgres (role `s2s2s` absent) — not ours; not touched. |
| E2E (Playwright) | blocked | Needs the app running against a provisioned DB (same dependency). |
| Live publishing | off by design | `PUBLISHING_ENABLED=false`; no provider credentials; no approved provider apps. |
| Persistent worker | absent | Vercel serverless cannot host it (no long-lived process). |
| Folder importer / local FS storage | absent | Needs a persistent host + filesystem. |
| Durable media storage | absent | No object store provisioned. |

**To run the blocked tests locally:**
```bash
open -a Docker                       # start Docker Desktop, wait for daemon
docker compose up -d postgres        # Postgres on localhost:5434
npm run db:setup                     # migrate + seed (uses .env.local DATABASE_URL on 5434)
npm run test:integration
npm run test:e2e
```
Use an isolated dev/test DB only — never production data.

## 7. Missing legal operator information (consolidated checklist)

Public legal pages are **DRAFT**. Do not declare them finalized or submit as final to any
provider. Each field below is a literal placeholder in the source; fill with legally
reviewed values, then remove the `Draft` / `[TO BE VERIFIED]` markers.

| # | Field | Where (source) | Placeholder |
|---|---|---|---|
| 1 | Operator legal name | `app/privacy` §1, `app/terms` intro | `[OPERATOR LEGAL NAME — TO BE VERIFIED]` |
| 2 | Postal address | `app/privacy` §1 | `[POSTAL ADDRESS — TO BE VERIFIED]` |
| 3 | Privacy contact email | `app/privacy` §1/§2 | `[CONTACT EMAIL — TO BE VERIFIED]` |
| 4 | Data-protection regime + lawful basis (GDPR etc.) | `app/privacy` §12 | `[TO BE VERIFIED]` — needs counsel |
| 5 | Support email | `app/support` | `[SUPPORT EMAIL — TO BE VERIFIED]` |
| 6 | Security contact | `app/support` | `[SECURITY CONTACT — TO BE VERIFIED]` |
| 7 | Data-deletion contact email | `app/data-deletion` | `[DATA DELETION CONTACT EMAIL — TO BE VERIFIED]` |
| 8 | Governing law & jurisdiction | `app/terms` §9 | `[GOVERNING LAW & JURISDICTION — TO BE VERIFIED]` |

## 8. Provider readiness (summary)

Full matrix: `docs/integrations/PROVIDER-READINESS-MATRIX.md`. OAuth callback (live today):
`https://s2s2s.vercel.app/api/oauth/callback` (single callback; provider carried in state).

| Provider | Adapter | Credentials | Authorized accounts | Approved scopes | Tested publishing | Production-ready |
|---|---|---|---|---|---|---|
| LinkedIn | implemented | none | none | none | no | no |
| Meta (Facebook/Instagram) | implemented | none | none | none | no | no |
| (others: YouTube, TikTok, X, Threads, Bluesky, Pinterest, Snapchat) | placeholder | none | none | none | no | no |

Zero providers are authorized or production-approved. Register **LinkedIn first** using
`docs/integrations/DEVELOPER-PORTAL-REGISTRY.md` (now carries live-URL columns). Do not
register external apps automatically; do not publish real content.

## 9. Infrastructure completion roadmap (cost-conscious, EU-first)

No paid services provisioned yet. Recommendation targets a **private multi-workspace**
use case, EU hosting, GDPR, low cost — not enterprise scale.

| Need | Recommended (EU-first) | Free tier | ~Monthly min | Notes |
|---|---|---|---|---|
| Managed Postgres | **Neon** (Frankfurt `eu-central-1`) | yes (scale-to-zero) | €0 → ~$19 | Serverless, Vercel-native integration; cleanest fit. Alt: Supabase (EU, bundles storage), Scaleway/Aiven (EU). |
| Object storage (S3-compatible) | **Hetzner Object Storage** or **Scaleway** (EU) | no / limited | ~€5 | True EU residency; S3 API works with existing `S3Storage`. Alt: Cloudflare R2 (cheapest egress, US-centric + DPA). |
| Persistent worker | **Hetzner VPS CX22** (Nuremberg/Helsinki) | no | ~€4–5 | Hosts the publishing worker (`worker/index.ts`), which already uses a DB-backed `JobLease`. Alt: Fly.io / Railway worker. |
| Durable scheduled jobs | Worker on the VPS + DB job lease | n/a | €0 (included) | No separate scheduler needed; `JobLease` + polling covers it. Vercel Cron can trigger but can't host long work. |
| Secure local asset ingestion | Folder watcher on the same VPS | n/a | €0 (included) | Needs persistent FS — the VPS provides it. |
| Monitoring / error reporting | **Sentry** (free) + Vercel Observability (included) | yes | €0 | Add Sentry DSN; Vercel gives request/runtime logs already. Alt: Axiom (EU, generous free). |

**Coherent minimal stack:** Vercel (web, existing) + Neon (Postgres, Frankfurt) + one
Hetzner VPS (worker + folder ingest) + Hetzner/Scaleway object storage + Sentry free.
All-EU, ≈ **€10–25/mo**, compatible with the current architecture with no code rewrite
(set `DATABASE_URL`, `MEDIA_STORAGE_BACKEND=s3` + S3 vars, `ENCRYPTION_KEY`, run the worker
on the VPS). Keep provisioning separate from this Vercel release; each needs its own
authorization.

## 10. Rollback instructions

The release is CLI-deployed; rollback does not touch git.

- **List production deployments:** `vercel ls s2s2s --scope willemgreydons-projects`
- **Roll back to the previous production deployment** (the 2h-prior one, or any Ready
  deployment): `vercel rollback <deployment-url> --scope willemgreydons-projects`
  (or `vercel promote <older-deployment-url> --scope willemgreydons-projects`).
- **Revert code:** `git revert <sha>` on `experience-upgrade`, push, redeploy
  `vercel deploy --prod`. The 4 commits above are atomic and independently revertable.
- **Disable the site entirely:** `vercel project pause s2s2s` (dashboard) or remove the
  production alias.
- **Env rollback:** `vercel env rm <NAME> <env>` / re-add. No credential-encryption key
  was set or rotated, so no stored-credential impact.

## 11. Exact actions still required (operator)

1. **Legal:** fill the 8 fields in §7 with counsel-reviewed values; remove draft markers.
2. **Custom domain:** add the DNS record in §5 at world4you; run `vercel domains verify …`;
   then set `APP_URL=https://s2s2s.mitterbergerlab.at` and re-register OAuth callbacks.
3. **Infra:** authorize + provision the §9 stack to enable the operational app.
4. **Providers:** register LinkedIn (then others) per the developer-portal registry.
5. **(Optional)** merge `experience-upgrade → main` and/or wire Vercel git integration if
   auto-deploy on push is wanted.
