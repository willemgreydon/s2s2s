# Initial User Provisioning (M03)

Date: 2026-11-28 · **No secrets in this file.** A generated/typed password is shown
once in your terminal and is never persisted, logged, or written here.

The secure provisioning mechanism **already exists** (`scripts/setup-db.ts`,
`scripts/admin.ts`). Do not build a new one and do not add a bootstrap HTTP
endpoint. This doc is the exact, safe operating procedure.

> ⚠️ **No production account is created by this document.** Creating the first
> production user is an owner-executed, explicitly-authorized step (brief §D5).

## Two mechanisms

1. **`npm run db:setup`** — migrate + seed the **first** admin and the three
   workspaces (`mitterbergerlab`, `sixfoldos`, `thinkingos`). Uses `ADMIN_EMAIL` +
   `ADMIN_PASSWORD` (password ≥16 chars, not starting with `REPLACE_`). Idempotent.
2. **`npm run admin -- provision <email> <workspaceSlug> <ROLE>`** — add a user to
   an existing workspace; prints a one-time generated password. Also
   `recover <email>`, `disable <email>`, `enable <email>`.

Roles: `OWNER ADMIN EDITOR REVIEWER PUBLISHER VIEWER`.

## Local reproduction (do this first — fully offline, no prod risk)

```sh
# 1. Start local Postgres (Docker). Pulls postgres:17-alpine on first run.
docker compose up -d postgres

# 2. Ensure .env.local has DATABASE_URL, APP_URL=http://localhost:3000,
#    ENCRYPTION_KEY (openssl rand -hex 32), SESSION_COOKIE_SECURE=false,
#    and a strong ADMIN_PASSWORD (>=16 chars). DO NOT commit .env.local.

# 3. Migrate + seed the first admin and workspaces.
npm run db:setup

# 4. Run the app and log in with ADMIN_EMAIL / ADMIN_PASSWORD at /login.
npm run dev   # http://localhost:3000

# 5. (Optional) prove the origin failure mode: set APP_URL to a different origin,
#    restart, and watch POST /api/auth/login return 403 INVALID_ORIGIN.
```

Verify: login returns 200 and lands on `/app`; a wrong password returns 401; repeated
failures return 429. DB health: `curl -s localhost:3000/api/health`.

## Production first-user — exact owner steps (run yourself; do NOT paste secrets to Claude)

Production users are created by running the **same scripts against the production
`DATABASE_URL`**, from your own trusted machine. Choose ONE path.

### Path A — seed the first owner + workspaces (recommended for a fresh prod DB)

```sh
# From your machine, with prod DATABASE_URL exported in THIS shell only (never in
# shell history: use a leading space or `read -s`). Use a managed/pooled connection.
export DATABASE_URL='postgres://…prod…'
export APP_URL='https://<your-canonical-prod-origin>'
export ENCRYPTION_KEY='<64-hex prod key>'
export SESSION_COOKIE_SECURE=true
export ADMIN_EMAIL='you@yourdomain'
read -s ADMIN_PASSWORD; export ADMIN_PASSWORD   # typed, not echoed, >=16 chars

npm run db:setup     # migrates + seeds owner + 3 workspaces, idempotent
unset ADMIN_PASSWORD
```

### Path B — add a user to an already-seeded prod DB

```sh
export DATABASE_URL='postgres://…prod…'
npm run admin -- provision you@yourdomain mitterbergerlab OWNER
# → prints: TEMP PASSWORD (shown once). Store it in your password manager, then
#   log in and change it (use `npm run admin -- recover you@yourdomain` to rotate).
```

### Safety rules (enforced by the scripts, restated)

- No hardcoded/default passwords; `ADMIN_PASSWORD` must be ≥16 chars and unique.
- Password is printed **once** to your terminal; never stored, logged, or in docs.
- Never pass the password as a CLI argument; use `read -s` / an env var in the
  current shell only; clear it with `unset` and avoid shell-history capture.
- `provision` requires the workspace to exist (run `db:setup` first for a fresh DB).
- Idempotent: re-running `db:setup` or `provision` for an existing user does not
  duplicate or reset it (provision only generates a password when creating).

### Post-provisioning verification

1. `GET /api/health` → `{"status":"ok","database":"connected"}`.
2. Log in at your canonical prod origin → 200 → `/app`.
3. In DB (read-only): `SELECT email,status FROM users;` and
   `SELECT slug FROM workspaces;` show the expected rows.
4. Rotate the temp password via the app or `admin recover`.

## Accidental-production protection

These scripts act on whatever `DATABASE_URL` is set — there is no environment name
guard. **Before running, echo the host (not the password) and confirm it is the
intended database.** The destructive reset path (`db:reset` / `--reset`) additionally
requires `CONFIRM_DB_RESET` to equal the target DB name. Never run `db:reset`
against production.
