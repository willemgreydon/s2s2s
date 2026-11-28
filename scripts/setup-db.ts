import { pool } from '../lib/server/db';
import { hashPassword } from '../lib/server/security';
import { loadServerEnv } from '../lib/server/env';
// Seed only. Schema is owned by scripts/migrate.ts (run `npm run db:migrate` first,
// or `npm run db:setup` which chains migrate + seed). Idempotent; no real credentials.
async function main() {
  loadServerEnv();
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length<16 || password.startsWith('REPLACE_'))
    throw new Error('Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of >=16 characters');
  const admin = await pool.query<{id:string}>('SELECT id FROM users WHERE email=$1',[email]);
  const userId = admin.rows[0]?.id ?? crypto.randomUUID();
  if (!admin.rows[0]) await pool.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',
    [userId,email,hashPassword(password)]);
  const brands = [ ['mitterbergerlab','Mitterberger:Lab'],['sixfoldos','Sixfold OS'],['thinkingos','ThinkingOS'] ];
  for (const [slug,name] of brands) {
    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO workspaces(id,slug,name) VALUES($1,$2,$3) ON CONFLICT(slug) DO NOTHING`,[id,slug,name]);
    const ws = await pool.query<{id:string}>('SELECT id FROM workspaces WHERE slug=$1',[slug]);
    await pool.query('INSERT INTO memberships(user_id,workspace_id,role) VALUES($1,$2,\'owner\') ON CONFLICT DO NOTHING',
      [userId,ws.rows[0].id]);
  }
  console.log(`Database ready; owner ${email}; workspaces: ${brands.map(x=>x[0]).join(', ')}`);
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());
