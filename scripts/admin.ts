import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { pool } from '../lib/server/db';
import { hashPassword } from '../lib/server/security';
import { loadServerEnv } from '../lib/server/env';
import { ROLES, isRole } from '../lib/shared/permissions';
import { ownerPasswordError, MIN_OWNER_PASSWORD_LENGTH } from '../lib/shared/auth';

/**
 * Administrative identity CLI — the Phase 02 onboarding and recovery mechanism.
 * No self-registration, no email delivery.
 *
 *   npm run admin -- provision    <email> <workspaceSlug> <ROLE>
 *   npm run admin -- recover      <email>   (generates a temp password — use set-password instead for the owner)
 *   npm run admin -- set-password <email>   (operator types the new password privately; nothing is printed)
 *   npm run admin -- disable      <email>
 *   npm run admin -- enable       <email>
 */

/** Reads a line from stdin without echoing it (muted readline). Requires a TTY. */
function readHidden(label: string): Promise<string> {
  process.stdout.write(label);
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
  return new Promise((resolve) => rl.question('', (a) => { rl.close(); process.stdout.write('\n'); resolve(a); }));
}

function ask(label: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(label, (a) => { rl.close(); resolve(a.trim()); }));
}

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

async function setPassword(email: string) {
  // Explicit production DB identity verification before any write.
  const who = await pool.query<{ db: string; usr: string }>('SELECT current_database() AS db, current_user AS usr');
  const row = (await pool.query<{ id: string; status: string }>(
    'SELECT id, status FROM users WHERE email=$1', [email]
  )).rows[0];
  if (!row) throw new Error(`no user ${email}`);
  process.stdout.write(
    `About to change the password for:\n` +
    `  email:    ${email}\n  user id:  ${row.id}\n  status:   ${row.status}\n` +
    `  database: ${who.rows[0].db} (role ${who.rows[0].usr})\n`
  );
  if ((await ask('Type the exact email to confirm this is the right identity/DB: ')) !== email) {
    throw new Error('confirmation did not match — aborted, no change made');
  }

  const pw = await readHidden(`New password (min ${MIN_OWNER_PASSWORD_LENGTH} chars, input hidden): `);
  const policy = ownerPasswordError(pw);
  if (policy) throw new Error(policy);
  if ((await readHidden('Re-enter to confirm: ')) !== pw) throw new Error('passwords did not match — aborted');

  // Transactional: hash + bump password_changed_at + revoke ALL sessions atomically.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE users SET password_hash=$2, password_changed_at=now() WHERE id=$1', [row.id, hashPassword(pw)]
    );
    const revoked = await client.query('DELETE FROM sessions WHERE user_id=$1', [row.id]);
    await client.query('COMMIT');
    console.log(`Password updated for ${email}; revoked ${revoked.rowCount ?? 0} session(s). Memberships preserved.`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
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
    case 'set-password': {
      if (!args[0]) throw new Error('usage: set-password <email>');
      await setPassword(args[0].toLowerCase());
      break;
    }
    case 'disable': case 'enable': {
      if (!args[0]) throw new Error(`usage: ${cmd} <email>`);
      await setStatus(args[0].toLowerCase(), cmd === 'disable' ? 'disabled' : 'active');
      break;
    }
    default:
      throw new Error('commands: provision | recover | set-password | disable | enable');
  }
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => pool.end());
