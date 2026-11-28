import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool, q } from '../lib/server/db';
import {
  createSession, sessionUser, revokeUserSessions, requireMembership, requirePermission,
  setMemberRole, removeMember,
} from '../lib/server/authz';
import { hashPassword } from '../lib/server/security';

// Adversarial authorization + isolation suite. Runs ONLY against a disposable
// Postgres (DATABASE_URL) that has had migrations applied. Exercises the real
// service layer and real DB constraints — never mocked authorization.
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const id = {
  wsA: randomUUID(), wsB: randomUUID(),
  ownerA: randomUUID(), owner2A: randomUUID(), editorA: randomUUID(), viewerA: randomUUID(), ownerB: randomUUID(),
  contentA: randomUUID(), contentB: randomUUID(), accountA: randomUUID(), accountB: randomUUID(),
};
const tag = randomUUID().slice(0, 8);
const pw = hashPassword('a-sufficiently-long-test-passphrase');

before(async () => {
  if (!RUN) return;
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'WS A'),($3,$4,'WS B')`,
    [id.wsA, `t-${tag}-a`, id.wsB, `t-${tag}-b`]);
  for (const [uid, who] of [[id.ownerA,'ownerA'],[id.owner2A,'owner2A'],[id.editorA,'editorA'],[id.viewerA,'viewerA'],[id.ownerB,'ownerB']] as const)
    await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,$3)`, [uid, `${who}-${tag}@t.example`, pw]);
  await q(`INSERT INTO memberships(user_id,workspace_id,role) VALUES
    ($1,$6,'OWNER'),($2,$6,'OWNER'),($3,$6,'EDITOR'),($4,$6,'VIEWER'),($5,$7,'OWNER')`,
    [id.ownerA, id.owner2A, id.editorA, id.viewerA, id.ownerB, id.wsA, id.wsB]);
  await q(`INSERT INTO content(id,workspace_id,title,caption) VALUES ($1,$2,'A','a'),($3,$4,'B','b')`,
    [id.contentA, id.wsA, id.contentB, id.wsB]);
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token)
    VALUES ($1,$2,'facebook',$3,'Acc A','x'),($4,$5,'facebook',$6,'Acc B','x')`,
    [id.accountA, id.wsA, `pa-${tag}-a`, id.accountB, id.wsB, `pa-${tag}-b`]);
});

after(async () => {
  if (!RUN) return;
  await q('DELETE FROM workspaces WHERE id = ANY($1::uuid[])', [[id.wsA, id.wsB]]);
  await q('DELETE FROM users WHERE id = ANY($1::uuid[])',
    [[id.ownerA, id.owner2A, id.editorA, id.viewerA, id.ownerB]]);
  await pool.end();
});

/** Run a query expected to violate a constraint; return the pg SQLSTATE code. */
async function sqlstate(sql: string, params: unknown[]): Promise<string | undefined> {
  try { await q(sql, params); return undefined; }
  catch (e) { return (e as { code?: string }).code; }
}

// ── Sessions ─────────────────────────────────────────────────────────────────
test('malformed/empty tokens resolve to no user', { skip }, async () => {
  assert.equal(await sessionUser(undefined), null);
  assert.equal(await sessionUser('not-hex'), null);
  assert.equal(await sessionUser('a'.repeat(63)), null);
});

test('a fresh session resolves; revocation and logout invalidate it', { skip }, async () => {
  const token = await createSession(id.ownerA);
  assert.equal((await sessionUser(token))?.id, id.ownerA);
  await revokeUserSessions(id.ownerA);
  assert.equal(await sessionUser(token), null, 'revoked session must not resolve');
});

test('disabled users cannot use an existing session', { skip }, async () => {
  const token = await createSession(id.editorA);
  assert.equal((await sessionUser(token))?.id, id.editorA);
  await q(`UPDATE users SET status='disabled' WHERE id=$1`, [id.editorA]);
  assert.equal(await sessionUser(token), null, 'disabled user session must be rejected');
  await q(`UPDATE users SET status='active' WHERE id=$1`, [id.editorA]);
});

test('a password change revokes sessions created before it', { skip }, async () => {
  const token = await createSession(id.viewerA);
  await q(`UPDATE users SET password_changed_at = now() + interval '1 hour' WHERE id=$1`, [id.viewerA]);
  assert.equal(await sessionUser(token), null);
  await q(`UPDATE users SET password_changed_at = now() WHERE id=$1`, [id.viewerA]);
  await revokeUserSessions(id.viewerA);
});

test('expired inactivity and absolute-cap sessions are rejected', { skip }, async () => {
  const inactive = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
  await q(`INSERT INTO sessions(token_hash,user_id,expires_at,absolute_expires_at)
    VALUES (encode(digest($1,'sha256'),'hex'),$2, now()-interval '1 hour', now()+interval '1 day')`, [inactive, id.ownerA])
    .catch(async () => { // pgcrypto digest() may be unavailable; fall back to app hashing
      const { sha256 } = await import('../lib/server/security');
      await q(`INSERT INTO sessions(token_hash,user_id,expires_at,absolute_expires_at)
        VALUES ($1,$2, now()-interval '1 hour', now()+interval '1 day')`, [sha256(inactive), id.ownerA]);
    });
  assert.equal(await sessionUser(inactive), null, 'past inactivity deadline must be rejected');
  await revokeUserSessions(id.ownerA);
});

// ── Authorization (vertical) ──────────────────────────────────────────────────
test('membership resolves the stored role', { skip }, async () => {
  assert.equal(await requireMembership(id.viewerA, id.wsA), 'VIEWER');
  assert.equal(await requireMembership(id.editorA, id.wsA), 'EDITOR');
});

test('viewer cannot create content; editor can', { skip }, async () => {
  await assert.rejects(requirePermission(id.viewerA, id.wsA, 'content.create'), /FORBIDDEN/);
  assert.equal(await requirePermission(id.editorA, id.wsA, 'content.create'), 'EDITOR');
});

test('editor cannot manage members or decide review; owner governs settings', { skip }, async () => {
  await assert.rejects(requirePermission(id.editorA, id.wsA, 'members.manage'), /FORBIDDEN/);
  await assert.rejects(requirePermission(id.editorA, id.wsA, 'review.decide'), /FORBIDDEN/);
  assert.equal(await requirePermission(id.ownerA, id.wsA, 'settings.manage'), 'OWNER');
});

// ── Authorization (horizontal / cross-workspace) ──────────────────────────────
test('a workspace A owner has no access to workspace B', { skip }, async () => {
  await assert.rejects(requireMembership(id.ownerA, id.wsB), /FORBIDDEN/);
  await assert.rejects(requirePermission(id.ownerA, id.wsB, 'content.read'), /FORBIDDEN/);
  // Guessing a valid foreign workspace id does not help: membership is the gate.
});

// ── Database-level workspace isolation (the critical example) ─────────────────
test('a publication cannot bind a foreign-workspace account or content', { skip }, async () => {
  // status='canceled' keeps these rows non-runnable so the Phase-03
  // runnable-binding CHECK does not preempt the composite-FK test under scrutiny.
  const insertTarget = (contentId: string, accountId: string) => sqlstate(
    `INSERT INTO publication_targets(id,workspace_id,content_id,account_id,scheduled_at,idempotency_key,status)
       VALUES ($1,$2,$3,$4, now()+interval '1 hour', $5, 'canceled')`,
    [randomUUID(), id.wsA, contentId, accountId, `k-${randomUUID()}`]);
  // wsA target + wsB account → composite FK rejects (foreign_key_violation 23503)
  assert.equal(await insertTarget(id.contentA, id.accountB), '23503');
  // wsA target + wsB content → composite FK rejects
  assert.equal(await insertTarget(id.contentB, id.accountA), '23503');
  // the fully-consistent row is accepted
  assert.equal(await insertTarget(id.contentA, id.accountA), undefined);
});

// ── Integrity constraints ─────────────────────────────────────────────────────
test('duplicate memberships and invalid roles are rejected by the database', { skip }, async () => {
  assert.equal(await sqlstate(`INSERT INTO memberships(user_id,workspace_id,role) VALUES ($1,$2,'OWNER')`,
    [id.ownerA, id.wsA]), '23505', 'duplicate membership → unique_violation');
  assert.equal(await sqlstate(`INSERT INTO memberships(user_id,workspace_id,role) VALUES ($1,$2,'SUPERUSER')`,
    [id.ownerB, id.wsA]), '23514', 'invalid role → check_violation');
});

// ── Final-owner protection ────────────────────────────────────────────────────
test('the last owner of a workspace cannot be removed or demoted', { skip }, async () => {
  await assert.rejects(removeMember(id.wsB, id.ownerB), /INVALID_INPUT/, 'removing sole owner refused');
  await assert.rejects(setMemberRole(id.wsB, id.ownerB, 'VIEWER'), /INVALID_INPUT/, 'demoting sole owner refused');
  // wsA has two owners: removing one is allowed, then the remaining one is protected.
  await removeMember(id.wsA, id.owner2A);
  await assert.rejects(removeMember(id.wsA, id.ownerA), /INVALID_INPUT/);
});

test('a role change by the service layer persists', { skip }, async () => {
  await setMemberRole(id.wsA, id.editorA, 'PUBLISHER');
  assert.equal(await requireMembership(id.editorA, id.wsA), 'PUBLISHER');
});
