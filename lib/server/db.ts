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

export type AuditEntry = {
  type: string;            // stable event identifier, e.g. 'auth.failed'
  actorId?: string | null; // acting user, when known
  workspaceId?: string | null;
  subjectId?: string | null;
  correlationId?: string | null;
  outcome?: string | null; // sanitized metadata only — never secrets/tokens/PII beyond identifiers
  detail?: string;
};

/**
 * Append a structured security audit event. Append-only by application
 * convention. Never pass passwords, session tokens, OAuth tokens or raw
 * recovery credentials in any field.
 */
export async function audit(e: AuditEntry) {
  await q(
    `INSERT INTO events(id,workspace_id,kind,detail,subject_id,actor_id,correlation_id,outcome)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [crypto.randomUUID(), e.workspaceId ?? null, e.type, e.detail ?? '', e.subjectId ?? null,
     e.actorId ?? null, e.correlationId ?? null, e.outcome ?? null]
  );
}
