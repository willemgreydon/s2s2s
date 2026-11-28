# Production Deployment

How to deploy s2s2s to Vercel. Written for the verified accounts in this session.
**The external steps below were prepared, not executed** (scope: prepare-everything).

## Verified context (2026-11-28)

| Item | Value |
|---|---|
| GitHub repo | `github.com/willemgreydon/s2s2s` (authed as `willemgreydon`) |
| Working branch | `experience-upgrade` |
| Vercel account (chosen) | `clausnisslmueller` (personal) |
| Vercel CLI | 62.1.0 |
| Framework | Next.js 16 (App Router), Node ≥ 22.18 |
| Package manager | npm (lockfile: `package-lock.json`) |
| Target domain | `https://s2s2s.mitterbergerlab.at` |

## Critical architecture constraint — read first

Vercel serverless functions are **not** persistent workers. These parts of s2s2s are
**not** serverless-compatible and must run on a persistent host (container/VM) or be
reworked before they function in production:

- **`worker/index.ts`** — the durable publishing + media worker (long-running loop,
  leases, heartbeats). Vercel cannot host it as-is.
- **Folder importer** (`FOLDER_AUTO_IMPORT`) — scans a local disk inbox.
- **Local media storage** (`MEDIA_STORAGE_BACKEND=local`) — refused in production; needs
  a private S3-compatible bucket.

**Therefore the supported first deployment is "restricted mode":** the Next.js web app
(public pages, login, authenticated UI, API) deploys to Vercel with
`PUBLISHING_ENABLED=false` and no live provider traffic. The worker, scheduler and
object storage are provisioned separately before any publishing is enabled. This matches
the product's fail-closed default and the brief's "informational surface deployed while
the application remains restricted".

## Step 1 — Push the branch (not done this session)

```bash
git push -u origin experience-upgrade
# Open a PR into the production branch via the established workflow; do not force-push.
```

## Step 2 — Link the Vercel project (personal scope)

```bash
vercel login            # if needed (interactive)
vercel link --scope clausnisslmueller
#   → project name: s2s2s
vercel git connect      # connect the GitHub repo for preview + prod deploys
```

Framework preset is auto-detected (Next.js). No custom `vercel.json` is needed; platform
defaults match (`next build`, no custom output dir, npm install from the lockfile).

## Step 3 — Environment variables

Add variables per `ENVIRONMENT-REGISTRY.md` with `vercel env add <NAME> production`
(and `preview` where applicable). **Do not** bulk-upload `.env.local`, copy localhost
`APP_URL`, or copy a dev `DATABASE_URL`. Set production:

```
APP_URL=https://s2s2s.mitterbergerlab.at
SESSION_COOKIE_SECURE=true
PUBLISHING_ENABLED=false
DATABASE_URL=<managed Postgres>        # provisioned separately (approval needed)
ENCRYPTION_KEY=<64-hex, generated once>
```

## Step 4 — Preview deploy

```bash
vercel                 # preview build + URL
```

Validate: landing `/`, `/privacy`, `/terms`, `/data-deletion`, `/support`, `/login`,
`/api/health`, protected `/app` (must require auth), missing-provider graceful handling.

## Step 5 — Production deploy

```bash
vercel --prod
```

Record the deployment ID, URL, commit SHA. Then configure the custom domain — see
`DOMAIN-AND-DNS.md`.

## Database & storage (separate provisioning — owner approval required)

- Managed Postgres (e.g. Neon/Supabase/Vercel Postgres) — run `npm run db:migrate` then
  `npm run db:setup` against it. **Never** auto-run destructive migrations in prod.
- Private S3-compatible bucket for `MEDIA_STORAGE_BACKEND=s3`.
- A persistent host for `worker/index.ts` before enabling publishing.

These may incur cost → not provisioned without explicit approval.
