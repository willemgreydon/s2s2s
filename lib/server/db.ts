import pg from 'pg';
const { Pool } = pg;
const globalForPool = globalThis as unknown as { s2s2sPool?: pg.Pool };
export const pool = globalForPool.s2s2sPool ?? new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 8,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000
});
if (process.env.NODE_ENV !== 'production') globalForPool.s2s2sPool = pool;
export async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) {
  return pool.query<T>(sql, params);
}
export async function logEvent(workspaceId: string, kind: string, detail: string, subjectId?: string) {
  await q('INSERT INTO events(id,workspace_id,kind,detail,subject_id) VALUES($1,$2,$3,$4,$5)',
    [crypto.randomUUID(),workspaceId,kind,detail,subjectId ?? null]);
}
