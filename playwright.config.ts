import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, PORT, E2E_ENV } from './tests/e2e/fixtures';

// Minimal browser smoke suite (Task U). Starts an isolated dev server against a
// disposable database (see global-setup) and drives the real UI. No OAuth, no
// provider traffic. Run: `npm run test:e2e`.
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.e2e.spec.ts',
  globalSetup: './tests/e2e/global-setup.ts',
  globalTeardown: './tests/e2e/global-teardown.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  // Production preview (build + start) into an isolated distDir, NOT `next dev`:
  // Next 16's dev-server singleton refuses a second dev server for this project
  // dir even on another port, and we must not kill a developer's running server.
  webServer: {
    command: 'npm run build && npm run start',
    env: { ...E2E_ENV, PORT: String(PORT) },
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
