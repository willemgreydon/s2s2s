# PostgreSQL provisioning — Neon (production)

Status: **procedure prepared, resource NOT created** (awaiting owner approval).
Preferred provider: **Neon** (serverless Postgres, free plan, EU region).

## Why Neon is compatible (verified against this codebase)

| Requirement | Code reality | Neon |
|---|---|---|
| Client | `pg` (node-postgres) `Pool`, `lib/server/db.ts` | ✅ standard wire protocol |
| Pooling | `new Pool({ max: 8, idleTimeoutMillis: 30000 })` | ✅ use the **pooled** (`-pooler`) host; Neon runs PgBouncer |
| TLS | no explicit `ssl` in pool config — read from the URL | ✅ append `?sslmode=require` to `DATABASE_URL` |
| Transactions | `BEGIN/COMMIT` in `lib/server/*` | ✅ |
| Job locking | fenced leases (`claimDue` / `recoverStaleLeases`, `FOR UPDATE SKIP LOCKED`) | ✅ session-pooled transactions |
| Extensions | `pgcrypto` only (`db/migrations/0003`, `gen_random_uuid`, `digest`) | ✅ supported |
| Serverless runtime | each Vercel function gets its own small pool | ✅ pooled endpoint absorbs it |

No code change is required. The migrations in `db/migrations/` run unmodified.

## Separate databases (never share across purposes)

| Env | Where | `DATABASE_URL` |
|---|---|---|
| development | local docker-compose Postgres, port 5434 | `postgres://s2s2s:s2s2s_dev_only@localhost:5434/s2s2s` |
| test / integration | **isolated** throwaway (local docker or a Neon *branch*) | never production |
| production | Neon project `s2s2s`, EU region, pooled host | `postgres://…-pooler.eu-central-1.aws.neon.tech/s2s2s?sslmode=require` |

**Never** use the foreign Postgres on port 55406. **Never** point integration tests at production — use the docker-compose service or a dedicated Neon branch.

## Provisioning procedure (run only after approval)

1. Create a Neon account / project `s2s2s`, region **EU (eu-central-1)**, Postgres 17.
2. Copy the **pooled** connection string; append `?sslmode=require` if absent.
3. Set it as `DATABASE_URL` in Vercel **Production** only:
   `vercel env add DATABASE_URL production --scope willemgreydons-projects`
4. Run migrations against it (non-destructive, forward-only):
   `DATABASE_URL="<neon pooled url>" npm run db:migrate`
   Re-run once to confirm idempotency (applies nothing).
5. Seed the first admin:
   `DATABASE_URL="<neon url>" ADMIN_EMAIL=… ADMIN_PASSWORD=… npm run db:setup`
   (`db:setup` runs `migrate` then `setup-db`.)
6. Redeploy production so functions pick up the new env.

## Destructive reset (disposable targets only — hardened Pass-05)

`npm run db:reset` is **fail-closed**: it is refused unless the target is an
explicitly allowlisted *disposable* endpoint. The production endpoint can never
be reset by this command, regardless of `NODE_ENV` or the database name. To reset
a disposable test branch (e.g. Neon `br-bitter-cherry-bhwmvfnj`) or a local
throwaway cluster, set ALL of:

- `DB_RESET_ALLOWED_ENDPOINTS` — the target's endpoint identity. For Neon this is
  the `ep-…` id with any `-pooler` suffix stripped (pooled and unpooled hosts
  normalize to the same id); for a local cluster it is `host:port`
  (e.g. `localhost:55406`). Comma/space-separated for multiple.
- `CONFIRM_DB_RESET=<database name>` — the exact DB name in the URL.
- `CONFIRM_DESTRUCTIVE=reset` — the explicit destructive acknowledgement.
- (recommended) `DB_PROD_ENDPOINTS=<prod ep-id>` — declared prod endpoint(s),
  always refused even if mistakenly allowlisted.

Example (disposable local cluster):
`DATABASE_URL=postgresql://postgres@localhost:55406/s2s2s_fresh DB_RESET_ALLOWED_ENDPOINTS=localhost:55406 CONFIRM_DB_RESET=s2s2s_fresh CONFIRM_DESTRUCTIVE=reset npm run db:reset`

Anything whose endpoint identity cannot be positively verified (a non-Neon,
non-loopback host) is refused. Full connection strings are never logged — only
the normalized endpoint id and DB name. Guard logic: `assertResetAllowed` in
`scripts/migrate.ts`; regression tests: `tests/migrate-reset-guard.test.ts`.

## Do NOT

- Run `npm run db:reset` / `--reset` against production — structurally refused;
  the prod endpoint is never allowlistable (see above).
- Create a paid plan without a second approval.
