import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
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

async function reset() {
  loadServerEnv();
  const dbName = new URL(process.env.DATABASE_URL!).pathname.replace(/^\//, '');
  // Destructive-reset safeguard: require an explicit confirmation naming the DB,
  // and refuse anything that looks like a managed/production database.
  if (process.env.CONFIRM_DB_RESET !== dbName)
    throw new Error(`Refusing reset: set CONFIRM_DB_RESET="${dbName}" to confirm dropping schema "public" of this database.`);
  if (process.env.NODE_ENV === 'production' || /prod/i.test(process.env.DATABASE_URL || ''))
    throw new Error('Refusing reset: database looks like production.');
  const client = await pool.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
    console.log(`reset: schema public dropped and recreated for "${dbName}"`);
  } finally {
    client.release();
  }
  await migrate();
}

const run = process.argv.includes('--reset') ? reset : migrate;
run().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => pool.end());
