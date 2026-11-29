import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { pool, q } from '../lib/server/db';
import { encrypt } from '../lib/server/security';
import { disconnectAccount, ConnectionError } from '../lib/server/connections';

// Regression coverage for the privacy/data-deletion guarantees (legal finalization):
// disconnecting an account must destroy the stored token, stop future publishing, and
// preserve already-published receipts for audit. Real disposable Postgres, no network.
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const tag = uuid().slice(0, 8);
const WS = uuid(), USER = uuid(), ACC = uuid();

/** Seed one fully-bound publication target in the given status; returns its id. */
async function seedTarget(status: string): Promise<string> {
  const cid = uuid(), rid = uuid(), vid = uuid(), rrid = uuid(), aid = uuid(), tid = uuid();
  await q(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status) VALUES($1,$2,'T','hello',ARRAY['x'],'approved')`, [cid, WS]);
  await q(`INSERT INTO content_revisions(id,workspace_id,content_id,rev_no,title,caption,hashtags,payload_digest)
           VALUES($1,$2,$3,1,'T','hello',ARRAY['x'],'d')`, [rid, WS, cid]);
  await q(`UPDATE content SET current_revision_id=$2 WHERE id=$1`, [cid, rid]);
  await q(`INSERT INTO content_variants(id,workspace_id,revision_id,provider,artifact_digest) VALUES($1,$2,$3,'facebook','v')`, [vid, WS, rid]);
  await q(`INSERT INTO review_requests(id,workspace_id,content_id,revision_id,destination_account_ids,status) VALUES($1,$2,$3,$4,ARRAY[$5]::uuid[],'APPROVED')`, [rrid, WS, cid, rid, ACC]);
  await q(`INSERT INTO approval_decisions(id,workspace_id,review_request_id,revision_id,decision) VALUES($1,$2,$3,$4,'APPROVED')`, [aid, WS, rrid, rid]);
  await q(`INSERT INTO approval_accounts(workspace_id,approval_id,account_id) VALUES($1,$2,$3)`, [WS, aid, ACC]);
  await q(`INSERT INTO publication_targets(id,workspace_id,content_id,account_id,revision_id,variant_id,approval_id,status,scheduled_at,idempotency_key)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,now(),$9)`, [tid, WS, cid, ACC, rid, vid, aid, status, uuid()]);
  return tid;
}

before(async () => {
  if (!RUN) return;
  await q(`INSERT INTO workspaces(id,slug,name) VALUES($1,$2,'D')`, [WS, `d-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'x')`, [USER, `d-${tag}@t.example`]);
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,status)
           VALUES($1,$2,'facebook',$3,'FB',$4,'connected')`, [ACC, WS, `da-${tag}`, encrypt('secret-token')]);
});
after(async () => {
  if (!RUN) return;
  await q('DELETE FROM workspaces WHERE id=$1', [WS]);
  await pool.end();
});

test('disconnect destroys the token, cancels pending jobs, preserves published receipts', { skip }, async () => {
  const scheduled = await seedTarget('scheduled');
  const published = await seedTarget('published');
  await q(`INSERT INTO publication_receipts(id,workspace_id,target_id,provider,account_id,remote_id,evidence_source)
           VALUES($1,$2,$3,'facebook',$4,'R-KEPT','provider_confirmed')`, [uuid(), WS, published, ACC]);

  await disconnectAccount(WS, USER, ACC);

  const acc = (await q<{ status: string; encrypted_token: string }>(
    `SELECT status,encrypted_token FROM accounts WHERE id=$1`, [ACC])).rows[0];
  assert.equal(acc.status, 'disconnected', 'account marked disconnected');
  assert.equal(acc.encrypted_token, 'revoked', 'stored token destroyed (overwritten), not a ciphertext');

  const sStatus = async (tid: string) => (await q<{ status: string }>(`SELECT status FROM publication_targets WHERE id=$1`, [tid])).rows[0].status;
  assert.equal(await sStatus(scheduled), 'canceled', 'scheduled publication canceled — no future posting');
  assert.equal(await sStatus(published), 'published', 'already-published target untouched');

  const receipt = (await q(`SELECT 1 FROM publication_receipts WHERE target_id=$1`, [published])).rowCount;
  assert.equal(receipt, 1, 'published receipt preserved for audit');
});

test('disconnecting an unknown account is rejected, not a silent no-op', { skip }, async () => {
  await assert.rejects(() => disconnectAccount(WS, USER, uuid()), (e: unknown) => e instanceof ConnectionError && (e as ConnectionError).message === 'NOT_FOUND');
});
