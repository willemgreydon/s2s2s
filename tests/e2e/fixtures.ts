import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Shared configuration for the browser smoke suite (Task U). An ISOLATED app
// instance on a dedicated port + a DISPOSABLE database + a tmp media root. No real
// OAuth, no provider traffic (PUBLISHING_ENABLED is never set).
export const PORT = 3123;
export const BASE_URL = `http://localhost:${PORT}`;
export const DB_NAME = 's2s2s_e2e';
export const DATABASE_URL = `postgresql://postgres@localhost:55406/${DB_NAME}`;
export const ADMIN_EMAIL = 'e2e@localhost.test';
export const ADMIN_PASSWORD = 'e2e-smoke-password-1234'; // >=16 chars, disposable DB only
export const MEDIA_ROOT = join(tmpdir(), 's2s2s-e2e-media');
export const WORKER_PID_FILE = join(tmpdir(), 's2s2s-e2e-worker.pid');

// A throwaway 64-hex encryption key — this DB holds no real credentials.
export const TEST_ENCRYPTION_KEY = '11'.repeat(32);
export const E2E_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL,
  APP_URL: BASE_URL,
  PORT: String(PORT),
  ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
  SESSION_COOKIE_SECURE: 'false',
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  MEDIA_STORAGE_BACKEND: 'local',
  MEDIA_LOCAL_ROOT: MEDIA_ROOT,
  // The isolated preview runs as NODE_ENV=production; the storage guard refuses
  // local media in prod unless this is set. The e2e root is a disposable tmp dir
  // (the sanctioned "single-host install" escape hatch) — real prod never sets it.
  MEDIA_ALLOW_LOCAL_IN_PROD: 'true',
  FOLDER_AUTO_IMPORT: 'false',
  // Isolated Next build output so the production preview coexists with a running
  // `next dev` (which owns .next) instead of tripping the dev-server singleton.
  NEXT_E2E_DIST_DIR: '.next-e2e',
  // PUBLISHING_ENABLED deliberately unset → fail-closed, zero provider traffic.
};
delete E2E_ENV.PUBLISHING_ENABLED;
