import { pool, q } from '../lib/server/db';
import { loadServerEnv } from '../lib/server/env';
import { open, seal, envelopeKid, activeKey, type CredentialContext } from '../lib/server/vault';

/**
 * Idempotent, guarded encryption key-rotation (Phase 05, Task H). Re-encrypts
 * credential envelopes under the ACTIVE key (ENCRYPTION_KEY / ENCRYPTION_KEY_ID),
 * decrypting old ones with historical keys (ENCRYPTION_KEYS_PREVIOUS). Safe by
 * construction:
 *   • dry-run by default (pass --execute to write)
 *   • bounded batches; each row rotated under a compare-and-swap on cred_version
 *     so a concurrent refresh is never clobbered
 *   • verifies the new envelope decrypts to the SAME plaintext before counting it
 *   • NEVER prints a token value; a decryption failure is reported, never replaced
 *     with a placeholder — a legacy/undecryptable credential is flagged for reauth
 *
 * Usage: npm run rotate-keys           (dry run)
 *        npm run rotate-keys -- --execute
 */

const EXECUTE = process.argv.includes('--execute');
const BATCH = 100;

function credContext(row: { id: string; workspace_id: string; provider: string; category: string; grant_id: string | null; account_id: string | null }): CredentialContext {
  return { workspaceId: row.workspace_id, provider: row.provider, category: row.category, credentialId: row.id, grantId: row.grant_id, accountId: row.account_id };
}

async function rotateCredentials(activeKid: string): Promise<{ rotated: number; skipped: number; failed: number }> {
  let rotated = 0, skipped = 0, failed = 0;
  for (;;) {
    const rows = (await q<{ id: string; workspace_id: string; provider: string; category: string; grant_id: string | null; account_id: string | null; token_envelope: string; cred_version: number }>(
      `SELECT id,workspace_id,provider,category,grant_id,account_id,token_envelope,cred_version
         FROM provider_credentials ORDER BY created_at LIMIT $1 OFFSET $2`, [BATCH, rotated + skipped + failed])).rows;
    if (!rows.length) break;
    for (const r of rows) {
      if (envelopeKid(r.token_envelope) === activeKid) { skipped++; continue; }
      try {
        const ctx = credContext(r);
        const plaintext = open(r.token_envelope, ctx);
        const next = seal(plaintext, ctx);
        if (open(next, ctx) !== plaintext) throw new Error('verify failed');  // never retire an unverified re-encryption
        if (EXECUTE) {
          const upd = await q(`UPDATE provider_credentials SET token_envelope=$2, cred_version=cred_version+1, updated_at=now()
                                 WHERE id=$1 AND cred_version=$3`, [r.id, next, r.cred_version]);
          if ((upd.rowCount ?? 0) === 0) { skipped++; continue; } // a concurrent refresh moved it; leave for the next run
        }
        rotated++;
      } catch (e) {
        failed++;
        console.error(`credential ${r.id}: cannot rotate (${e instanceof Error ? e.message : e}) — flag for reauthorization`);
      }
    }
  }
  return { rotated, skipped, failed };
}

async function rotateAccountTokens(activeKid: string): Promise<{ rotated: number; skipped: number; legacy: number; failed: number }> {
  let rotated = 0, skipped = 0, legacy = 0, failed = 0;
  const rows = (await q<{ id: string; workspace_id: string; provider: string; encrypted_token: string }>(
    `SELECT id,workspace_id,provider,encrypted_token FROM accounts WHERE status <> 'disconnected' AND encrypted_token <> 'revoked'`)).rows;
  for (const r of rows) {
    if (!r.encrypted_token.startsWith('v2:')) { legacy++; continue; }       // legacy v1 → reauth, not rotation
    if (envelopeKid(r.encrypted_token) === activeKid) { skipped++; continue; }
    const ctx: CredentialContext = { workspaceId: r.workspace_id, provider: r.provider, category: 'account_token', credentialId: r.id, accountId: r.id };
    try {
      const plaintext = open(r.encrypted_token, ctx);
      const next = seal(plaintext, ctx);
      if (open(next, ctx) !== plaintext) throw new Error('verify failed');
      if (EXECUTE) await q(`UPDATE accounts SET encrypted_token=$2 WHERE id=$1`, [r.id, next]);
      rotated++;
    } catch (e) { failed++; console.error(`account ${r.id}: cannot rotate (${e instanceof Error ? e.message : e}) — flag for reauthorization`); }
  }
  return { rotated, skipped, legacy, failed };
}

async function main() {
  loadServerEnv();
  const { kid } = activeKey();
  console.log(`key rotation: active key id "${kid}" — ${EXECUTE ? 'EXECUTE (writing)' : 'DRY RUN (no writes; pass --execute)'}`);
  const creds = await rotateCredentials(kid);
  const accts = await rotateAccountTokens(kid);
  console.log(`provider_credentials: ${creds.rotated} ${EXECUTE ? 'rotated' : 'to rotate'}, ${creds.skipped} already current, ${creds.failed} undecryptable`);
  console.log(`account tokens:       ${accts.rotated} ${EXECUTE ? 'rotated' : 'to rotate'}, ${accts.skipped} already current, ${accts.legacy} legacy-v1 (reauth), ${accts.failed} undecryptable`);
  if (creds.failed + accts.failed > 0) process.exitCode = 1;
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => pool.end());
