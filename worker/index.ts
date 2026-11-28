import { pool, q } from '../lib/server/db';
import { importFolders } from '../lib/server/importer';
import { executePublication } from '../lib/server/publisher';
import { cleanupAuthAttempts } from '../lib/server/throttle';
import { loadServerEnv, publishingEnabled } from '../lib/server/env';
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
let stopping=false;
process.on('SIGINT',()=>{stopping=true;});
process.on('SIGTERM',()=>{stopping=true;});
async function claim():Promise<string|null> {
  // Only claim fully-bound targets whose approval is still valid (not revoked).
  // Authority is the approval_decision — never the mutable content.status (INV-05).
  const result=await q<{id:string}>(`UPDATE publication_targets p
    SET status='publishing',attempted_at=now()
    WHERE p.id=(SELECT t.id FROM publication_targets t
      JOIN accounts a ON a.id=t.account_id
      JOIN approval_decisions d ON d.id=t.approval_id
      WHERE t.status='scheduled' AND t.scheduled_at<=now()
        AND t.revision_id IS NOT NULL AND t.variant_id IS NOT NULL
        AND d.revoked_at IS NULL AND a.status='connected'
      ORDER BY t.scheduled_at,t.id FOR UPDATE OF t SKIP LOCKED LIMIT 1)
    RETURNING p.id`);
  return result.rows[0]?.id ?? null;
}
async function main() {
  loadServerEnv();
  const canPublish=publishingEnabled();
  console.log(`s2s2s worker online. Publishing ${canPublish?'ENABLED':'DISABLED (fail-closed; no targets will be claimed or posted)'}. Safe mode: no automatic retry after uncertain provider outcomes.`);
  let lastImport=0, lastCleanup=0;
  while(!stopping) {
    try {
      if(process.env.FOLDER_AUTO_IMPORT==='true' && Date.now()-lastImport>30000) {
        const imported=await importFolders();
        imported.filter(x=>x.outcome!=='unchanged').forEach(x=>console.log('import',x));
        lastImport=Date.now();
      }
      if(Date.now()-lastCleanup>300000) { await cleanupAuthAttempts(); lastCleanup=Date.now(); }
      // Fail-closed: when publishing is disabled, never claim a target (no DB mutation, no provider call).
      if (canPublish) {
        const target=await claim();
        if (target) { await executePublication(target); continue; }
      }
    } catch(e) { console.error('worker error',e); }
    await wait(5000);
  }
  await pool.end();
}
main().catch(e=>{console.error(e);process.exit(1)});
