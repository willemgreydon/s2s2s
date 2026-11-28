import { hostname } from 'node:os';
import { pool } from '../lib/server/db';
import { importFolders } from '../lib/server/importer';
import { claimDue, recoverStaleLeases, executePublication } from '../lib/server/publisher';
import { recoverStaleJobs, runOneJob } from '../lib/server/media/jobs';
import { collectOrphans, sweepTombstoned } from '../lib/server/media/gc';
import { cleanupAuthAttempts } from '../lib/server/throttle';
import { loadServerEnv, publishingEnabled } from '../lib/server/env';

// Durable publishing worker (Phase 04). Each process has a unique identity; it
// recovers abandoned leases, then claims one due publication at a time under a
// fenced lease and executes it. Fail-closed: when PUBLISHING_ENABLED is not
// 'true' it claims nothing, recovers nothing and makes no provider call.

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const WORKER_ID = `${hostname()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
let stopping = false;
const stop = () => { stopping = true; };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

async function main() {
  loadServerEnv();
  const canPublish = publishingEnabled();
  console.log(`s2s2s worker ${WORKER_ID} online. Publishing ${canPublish ? 'ENABLED' : 'DISABLED (fail-closed; no claim, no recovery, no provider call)'}. Lease fencing active; ambiguous outcomes are never auto-retried.`);
  let lastImport = 0, lastCleanup = 0, lastGc = 0;
  while (!stopping) {
    try {
      if (process.env.FOLDER_AUTO_IMPORT === 'true' && Date.now() - lastImport > 30000) {
        (await importFolders()).filter(x => x.outcome !== 'unchanged').forEach(x => console.log('import', x));
        lastImport = Date.now();
      }
      if (Date.now() - lastCleanup > 300000) { await cleanupAuthAttempts(); lastCleanup = Date.now(); }
      // Conservative media GC: OFF unless explicitly enabled. Two-stage + 24h grace
      // (reference-safe) so unreferenced orphan objects are reclaimed, never live media.
      if (process.env.MEDIA_GC_ENABLED === 'true' && Date.now() - lastGc > 600000) {
        await collectOrphans(); await sweepTombstoned(); lastGc = Date.now();
      }
      // Media processing is local-only (no provider call) → runs regardless of the
      // publishing kill-switch. Recover abandoned job leases, then process one due
      // job under a fenced lease. Bounded concurrency: one job per loop tick.
      await recoverStaleJobs();
      if (stopping) break;
      const jobOutcome = await runOneJob(WORKER_ID);
      if (jobOutcome && jobOutcome !== 'skipped') continue; // more media work may remain — poll again
      if (canPublish) {
        // Recover crashed workers' leases first, then claim one due job.
        await recoverStaleLeases(WORKER_ID);
        if (stopping) break; // graceful shutdown: stop before starting new external work
        const claim = await claimDue(WORKER_ID);
        if (claim) {
          await executePublication(claim.id, { workerId: WORKER_ID, leaseToken: claim.leaseToken, enabled: true });
          continue; // poll again immediately while work remains
        }
      }
    } catch (e) { console.error('worker error', e); }
    await wait(5000);
  }
  console.log(`worker ${WORKER_ID} stopping; no new jobs claimed. In-flight uncertain operations are left recoverable.`);
  await pool.end();
}
main().catch(e => { console.error(e); process.exit(1); });
