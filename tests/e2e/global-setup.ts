import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { E2E_ENV, DB_NAME, MEDIA_ROOT, WORKER_PID_FILE } from './fixtures';

// Provision a DISPOSABLE database + the media worker for the smoke suite. Idempotent:
// drops and recreates s2s2s_e2e on the local :55406 cluster, migrates + seeds it,
// then starts the media worker (processes rendition jobs; makes NO provider call).
export default async function globalSetup() {
  const admin = 'postgresql://postgres@localhost:55406/postgres';
  execFileSync('psql', [admin, '-v', 'ON_ERROR_STOP=1', '-c', `DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`], { stdio: 'inherit' });
  execFileSync('psql', [admin, '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${DB_NAME}`], { stdio: 'inherit' });
  mkdirSync(MEDIA_ROOT, { recursive: true });

  const run = (args: string[]) => execFileSync('node', ['--import', 'tsx', ...args], { env: E2E_ENV, stdio: 'inherit' });
  run(['scripts/migrate.ts']);
  run(['scripts/setup-db.ts']);

  // Start the media worker detached; record its pid for teardown.
  const worker: ChildProcess = spawn('node', ['--import', 'tsx', 'worker/index.ts'], { env: E2E_ENV, stdio: 'ignore', detached: true });
  worker.unref();
  if (worker.pid) writeFileSync(WORKER_PID_FILE, String(worker.pid));
  console.log(`e2e: database ${DB_NAME} ready; media worker pid ${worker.pid}`);
}
