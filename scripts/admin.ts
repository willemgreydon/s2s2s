import { randomBytes } from 'node:crypto';
import { pool } from '../lib/server/db';
import { hashPassword } from '../lib/server/security';
import { loadServerEnv } from '../lib/server/env';
import { ROLES, isRole } from '../lib/shared/permissions';

/**
 * Administrative identity CLI — the Phase 02 onboarding and recovery mechanism.
 * No self-registration, no email delivery. A generated credential is printed to
 * the operator's terminal ONCE and never persisted or logged by the app.
 *
 *   npm run admin -- provision <email> <workspaceSlug> <ROLE>
 *   npm run admin -- recover   <email>
 *   npm run admin -- disable   <email>
 *   npm run admin -- enable    <email>
 */

function genPassword(): string {
  // 24 bytes → 32 url-safe chars. High-entropy, no composition rules needed.
  return randomBytes(24).toString('base64url');
}

async function userId(email: string): Promise<string | null> {
  return (await pool.query<{ id: string }>('SELECT id FROM users WHERE email=$1', [email])).rows[0]?.id ?? null;
}

async function provision(email: string, slug: string, role: string) {
  if (!isRole(role)) throw new Error(`role must be one of ${ROLES.join(', ')}`);
  const ws = (await pool.query<{ id: string }>('SELECT id FROM workspaces WHERE slug=$1', [slug])).rows[0];
  if (!ws) throw new Error(`no workspace with slug "${slug}"`);
  let id = await userId(email);
  let tempPassword: string | null = null;
  if (!id) {
    id = crypto.randomUUID();
    tempPassword = genPassword();
    await pool.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)', [id, email, hashPassword(tempPassword)]);
  }
  await pool.query(
    `INSERT INTO memberships(user_id,workspace_id,role) VALUES($1,$2,$3)
     ON CONFLICT (user_id,workspace_id) DO UPDATE SET role=EXCLUDED.role, updated_at=now()`,
    [id, ws.id, role]
  );
  console.log(`Provisioned ${email} as ${role} in ${slug}.`);
  if (tempPassword) console.log(`TEMP PASSWORD (give to the user securely, shown once): ${tempPassword}`);
}

async function recover(email: string) {
  const id = await userId(email);
  if (!id) throw new Error(`no user ${email}`);
  const next = genPassword();
  // Bump password_changed_at AND delete sessions: belt-and-suspenders revocation.
  await pool.query('UPDATE users SET password_hash=$2, password_changed_at=now() WHERE id=$1', [id, hashPassword(next)]);
  const revoked = await pool.query('DELETE FROM sessions WHERE user_id=$1', [id]);
  console.log(`Recovered ${email}; revoked ${revoked.rowCount ?? 0} session(s).`);
  console.log(`NEW PASSWORD (shown once): ${next}`);
}

async function setStatus(email: string, status: 'active' | 'disabled') {
  const id = await userId(email);
  if (!id) throw new Error(`no user ${email}`);
  await pool.query('UPDATE users SET status=$2 WHERE id=$1', [id, status]);
  if (status === 'disabled') {
    const revoked = await pool.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    console.log(`Disabled ${email}; revoked ${revoked.rowCount ?? 0} session(s).`);
  } else {
    console.log(`Enabled ${email}.`);
  }
}

async function main() {
  loadServerEnv();
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case 'provision': {
      const [email, slug, role] = args;
      if (!email || !slug || !role) throw new Error('usage: provision <email> <workspaceSlug> <ROLE>');
      await provision(email.toLowerCase(), slug, role.toUpperCase());
      break;
    }
    case 'recover': {
      if (!args[0]) throw new Error('usage: recover <email>');
      await recover(args[0].toLowerCase());
      break;
    }
    case 'disable': case 'enable': {
      if (!args[0]) throw new Error(`usage: ${cmd} <email>`);
      await setStatus(args[0].toLowerCase(), cmd === 'disable' ? 'disabled' : 'active');
      break;
    }
    default:
      throw new Error('commands: provision | recover | disable | enable');
  }
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => pool.end());
