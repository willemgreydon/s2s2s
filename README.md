# s2s2s. — Social Media Automation Engine

**Everything is a signal.** S₁ Source → S₂ Synthesis → S₃ Social.

A local-development starter for the three Mitterberger:Lab brand workspaces: **Mitterberger:Lab, Sixfold OS, ThinkingOS**. The UI follows the supplied s2s2s visual identity (Signal Ink, Signal Acid, editorial grid and signal-flow artwork). It is a functional foundation, **not yet a production-certified SaaS or an all-platform publishing product**.

## What works in this scaffold

- Next.js App Router / React / TypeScript workspace UI with navigation, real metrics and editorial states.
- Authenticated single-owner login, PostgreSQL records, workspace isolation checks, AES-256-GCM encrypted provider credentials.
- Filesystem import of `post.json`, `caption.md`, `hashtags.txt`, JPEG/PNG/WebP assets, revision-aware SHA-256 deduplication.
- Manual draft creation, approvals, per-account future scheduling, live worker claiming with PostgreSQL `SKIP LOCKED`.
- Official OAuth scaffolding for Facebook Pages and Instagram professional accounts via Meta Login and for LinkedIn member accounts.
- Provider publishing adapters: Facebook Page text / single JPEG or PNG; LinkedIn member text; Instagram professional single JPEG or PNG **with public HTTPS media access**.
- Per-target statuses, receipts, audit events, explicit `needs_reconcile` on uncertain outcomes; no duplicate-prone blind retries.
- Optional opt-in folder auto-scheduling: **off by default**.

**Not implemented:** TikTok/Snapchat/Threads/YouTube/Pinterest/X publishing, LinkedIn media, Instagram carousels/reels, video processing, analytics API ingestion, AI copywriting, browser workflow canvas, public REST SDK/webhooks, token refresh/background health checks, full RBAC, distributed rate limiting. Their modules are shown as planned, not functional.

## Local quickstart (macOS/Linux)

Requirements: **Node.js 22.18+**, npm, Docker Desktop (with Compose). For actual publishing: developer apps, approved OAuth scopes and authorized social accounts.

```bash
unzip s2s2s-starter.zip
cd s2s2s-starter
cp .env.example .env.local
# Edit ADMIN_EMAIL, ADMIN_PASSWORD, ENCRYPTION_KEY (see below)
docker compose up -d postgres
npm install
npm run db:setup
npm run dev
```

Open **http://localhost:3000**. Sign in using the `ADMIN_EMAIL` / `ADMIN_PASSWORD` you set. In a second terminal:

```bash
npm run worker
```

Generate a 64-character encryption secret:

```bash
openssl rand -hex 32
```

Replace `ENCRYPTION_KEY` in `.env.local` with the result. Set an **original password of at least 16 characters**; do not keep the placeholder. `npm run db:setup` creates the initial account if absent and seeds the three brand workspaces. To change an existing password, use a deliberate credential-rotation procedure; rerunning setup does **not** silently reset the owner password.

### First working workflow (no social account required)

1. Sign in. From **Sources**, click **Import folders now**.
2. The included `content/inbox/mitterbergerlab/launch-preview` sample becomes a draft.
3. Open **Studio** or **Review**, verify it and click **Approve**.
4. In **Channels**, connect Meta or LinkedIn using your developer app and authorized account.
5. In **Studio**, schedule the approved draft to a connected account at a future date.
6. Keep `npm run worker` running. Under **Calendar**, inspect the per-account delivery state and remote publication ID.

An actual live platform post will not occur without successfully configured OAuth app credentials/permissions and a connected account. Never use a real brand for initial adapter tests; connect a controlled test Page/account first.

## Automated folder publishing

The worker can import any new/changed content folder every 30 seconds with `FOLDER_AUTO_IMPORT=true`. This **does not automatically publish drafts**. To authorize future unattended scheduling, set `AUTO_PUBLISH_IMPORTED=true` and, in the individual `post.json`, set `autoPublish=true`, a future `scheduledAt`, and the exact `targetAccountIds` from your connected workspace. All conditions must match. See [`content/inbox/README.md`](content/inbox/README.md). Stop the worker to stop unattended publishing. Pending jobs already in the database remain pending until explicitly canceled or processed.

## Official APIs and limitations

| Channel | Starter capability | Requirements |
|---|---|---|
| Facebook | Page text or 1 JPEG/PNG | Meta app, Facebook Login, Page token, `pages_manage_posts`, appropriate access level |
| Instagram | Professional account, 1 JPEG/PNG | Facebook Page-linked professional Instagram account, content publishing permission, publicly reachable HTTPS asset URL |
| LinkedIn | Member text-only | LinkedIn app, OIDC + Share on LinkedIn, `w_member_social`; valid member token |
| TikTok | Planned, **not connected** | Content Posting API product, scopes, audits; creator UI/media validation |
| Snapchat | Planned, **not connected** | Public Profile API access, authorization and compliant media pipeline |

Documentation: [`docs/engineering/CONNECTORS.md`](docs/engineering/CONNECTORS.md).

## Commands

```bash
npm run dev         # web frontend / API
npm run worker      # persistent queue processor + optional folder scanner
npm run importer    # one-time CLI import
npm run db:setup    # create SQL tables & initial owner/workspaces
npm run typecheck   # TypeScript check (after npm install)
npm test            # node:test unit checks
npm run build       # Next production build
```

The worker and the Next server must share the same database, encryption key, and media storage. A `published` badge is shown **only after an API receipt**. When a provider outcome is ambiguous, the job becomes `needs_reconcile` to avoid silently duplicating a public post.

## Project structure

```text
app/                   Next.js pages and authenticated route handlers
components/            Dashboard, login, signal graphic
lib/server/            PostgreSQL, auth, OAuth crypto, importer, publishing adapters
lib/shared/            Channel capability matrix + caption normalization
worker/                Independent queue worker and folder scanner
scripts/               Database bootstrap and import CLI
db/schema.sql          PostgreSQL schema
content/inbox/         Per-brand source folders (with a sample post)
storage/media/         Local media copies (gitignored)
docs/                  Brand, architecture, API, connectors, production checklist
```

## Before deployment

The target URL is **https://s2s2s.mitterbergerlab.at**, but the ZIP performs no DNS, hosting, social-platform app verification or live deployment. For production, use a persistent worker/container environment and managed PostgreSQL; migrate media to durable object storage, implement queued job recovery, secret management/rotation, backups, monitoring, rate limiting and a security review. **Do not run this local starter as a public internet service as-is.** See [`docs/engineering/PRODUCTION-READINESS.md`](docs/engineering/PRODUCTION-READINESS.md).

## Attribution / brand status

Brand source: [`docs/brand/BRAND-FOUNDATION.md`](docs/brand/BRAND-FOUNDATION.md). s2s2s naming and trademark clearance remain pending. Brand visuals in `docs/reference/` are user-supplied references; application UI is newly built from the accompanying palette and design principles.
