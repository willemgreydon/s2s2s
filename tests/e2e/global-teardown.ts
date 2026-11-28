import { readFileSync, rmSync } from 'node:fs';
import { WORKER_PID_FILE } from './fixtures';

// Stop the media worker started in global-setup. The disposable DB is left in place
// (cheap to inspect after a failure; recreated on the next run).
export default async function globalTeardown() {
  try {
    const pid = Number(readFileSync(WORKER_PID_FILE, 'utf8').trim());
    if (pid) { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } }
    rmSync(WORKER_PID_FILE, { force: true });
  } catch { /* nothing to stop */ }
}
