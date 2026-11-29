import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { pool } from '../lib/server/db';
import { loadServerEnv } from '../lib/server/env';

/**
 * Forward-only, deterministic SQL migrations.
 *
 * - Files live in db/migrations/, named NNNN_description.sql, applied in
 *   lexical order. Each runs inside its own transaction.
 * - schema_migrations records each applied file with a sha256 checksum.
 * - Already-applied files are integrity-checked: if a committed migration's
 *   bytes changed, we refuse rather than silently skip (forward-only).
 * - A Postgres advisory lock serialises concurrent runners.
 *
 * Policy: migrations are forward-only. To change schema, add a new file;
 * never edit an applied one. Rollback = write a new compensating migration.
 */

const MIGRATIONS_DIR = resolve('db/migrations');
const ADVISORY_LOCK_KEY = 4823710; // arbitrary, stable app-wide key for migrate runs

async function listMigrations() {
  const files = (await readdir(MIGRATIONS_DIR)).filter(f => f.endsWith('.sql')).sort();
  const out: { version: string; sql: string; checksum: string }[] = [];
  for (const version of files) {
    const sql = await readFile(resolve(MIGRATIONS_DIR, version), 'utf8');
    out.push({ version, sql, checksum: createHash('sha256').update(sql).digest('hex') });
  }
  return out;
}

async function migrate() {
  loadServerEnv();
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const applied = new Map<string, string>(
      (await client.query<{ version: string; checksum: string }>('SELECT version,checksum FROM schema_migrations')).rows
        .map(r => [r.version, r.checksum]));
    let ran = 0;
    for (const m of await listMigrations()) {
      const prior = applied.get(m.version);
      if (prior !== undefined) {
        if (prior !== m.checksum)
          throw new Error(`Migration ${m.version} was modified after being applied (checksum mismatch). Migrations are forward-only; add a new migration instead.`);
        continue;
      }
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)', [m.version, m.checksum]);
        await client.query('COMMIT');
        console.log(`applied ${m.version}`);
        ran++;
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${m.version} failed and was rolled back: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    console.log(ran ? `migrations complete: ${ran} applied` : 'migrations complete: already up to date');
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => {});
    client.release();
  }
}

/**
 * Pool-independent, positively-verified identity of a destructive-reset target,
 * or throw (fail-closed) if the identity cannot be established. Neon pooled
 * (`-pooler`) and unpooled hosts for the same compute normalise to one endpoint
 * id; loopback clusters are a verifiable disposable type keyed by host:port.
 * Anything else is unverifiable and therefore refused.
 */
export function resetTargetIdentity(databaseUrl: string | undefined): string {
  if (!databaseUrl) throw new Error('Refusing reset: DATABASE_URL is not set.');
  let u: URL;
  try { u = new URL(databaseUrl); } catch { throw new Error('Refusing reset: DATABASE_URL is not a parseable URL.'); }
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1')
    return `${host}:${u.port || '5432'}`;
  if (host.endsWith('.neon.tech')) {
    const id = host.split('.')[0].replace(/-pooler$/, ''); // pooled & unpooled → one identity
    if (!/^ep-[a-z0-9-]+$/.test(id))
      throw new Error('Refusing reset: Neon endpoint identity could not be parsed.');
    return id;
  }
  throw new Error('Refusing reset: target database identity could not be positively verified as a disposable endpoint.');
}

const idList = (v: string | undefined): string[] =>
  (v ?? '').split(/[\s,]+/).map(s => s.trim().toLowerCase()).filter(Boolean);

/**
 * Fail-closed authorization for a destructive schema reset (defense-in-depth).
 * Pure and side-effect-free so it can be unit-tested without a database. A reset
 * is refused unless ALL hold: the target identity is positively verified; it is
 * NOT a declared production endpoint; it is explicitly present in the configured
 * disposable allowlist (never derived from the URL); NODE_ENV is not production;
 * and both the DB-name and the extra destructive confirmations are supplied.
 * NODE_ENV and the database name are confirmations only — never authorizers.
 */
export function assertResetAllowed(env: Record<string, string | undefined> = process.env): { identity: string; dbName: string } {
  const identity = resetTargetIdentity(env.DATABASE_URL);
  const dbName = new URL(env.DATABASE_URL!).pathname.replace(/^\//, '');

  if (env.NODE_ENV === 'production')
    throw new Error('Refusing reset: NODE_ENV=production.');
  if (idList(env.DB_PROD_ENDPOINTS).includes(identity))
    throw new Error('Refusing reset: target is a declared production endpoint (DB_PROD_ENDPOINTS).');

  const allowed = idList(env.DB_RESET_ALLOWED_ENDPOINTS);
  if (allowed.length === 0)
    throw new Error('Refusing reset: no disposable target configured. Set DB_RESET_ALLOWED_ENDPOINTS to the test endpoint id(s).');
  if (!allowed.includes(identity))
    throw new Error('Refusing reset: target endpoint is not in DB_RESET_ALLOWED_ENDPOINTS; destructive reset is only permitted against an explicitly allowlisted disposable database.');

  if (env.CONFIRM_DB_RESET !== dbName)
    throw new Error(`Refusing reset: set CONFIRM_DB_RESET="${dbName}" to confirm the target database.`);
  if (env.CONFIRM_DESTRUCTIVE !== 'reset')
    throw new Error('Refusing reset: set CONFIRM_DESTRUCTIVE=reset to confirm the destructive DROP SCHEMA.');

  return { identity, dbName };
}

async function reset() {
  loadServerEnv();
  const { identity, dbName } = assertResetAllowed(); // fail-closed; throws unless explicitly allowlisted
  const client = await pool.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
    console.log(`reset: schema public dropped and recreated for "${dbName}" (endpoint ${identity})`);
  } finally {
    client.release();
  }
  await migrate();
}

// Only auto-run when invoked as a script; importing this module (e.g. in tests)
// must not connect to a database or tear the pool down.
const isMain = process.argv[1] ? pathToFileURL(process.argv[1]).href === import.meta.url : false;
if (isMain) {
  const run = process.argv.includes('--reset') ? reset : migrate;
  run().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => pool.end());
}
