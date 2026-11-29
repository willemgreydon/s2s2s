import { test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { login, goToView } from './helpers';

// Visual-evidence capture for EXP-02/03 Phase 2 (§12). Renders the new spatial
// system against the disposable DB and saves PNGs to tests/e2e/__screens__/.
const DIR = join(process.cwd(), 'tests', 'e2e', '__screens__');
mkdirSync(DIR, { recursive: true });
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: join(DIR, `${project}-${name}.png`), fullPage: false });

test('desktop: overview, workspace switcher, command palette, channels', async ({ page }, info) => {
  const p = info.project.name;
  // Capture the resting state: disabling entrance motion avoids catching a floating
  // surface mid-fade (Playwright's visibility check ignores opacity).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await login(page); // login at the default desktop viewport (nav button is desktop-only)
  await page.setViewportSize({ width: 1440, height: 900 });
  await shot(page, 'overview-desktop', p);

  await page.getByRole('button', { name: /Current workspace:/ }).click();
  await page.getByRole('dialog', { name: 'Switch workspace' }).waitFor();
  await shot(page, 'workspace-switcher-desktop', p);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Open command palette' }).click();
  await page.getByRole('dialog', { name: 'Command palette' }).waitFor();
  await shot(page, 'command-palette-desktop', p);
  await page.keyboard.press('Escape');

  await goToView(page, 'Channels');
  await page.getByRole('heading', { name: 'Connected channels' }).waitFor();
  await shot(page, 'channels-provider-icons-desktop', p);
});

test('mobile: overview, navigation, workspace switcher, command palette', async ({ page }, info) => {
  const p = info.project.name;
  await page.emulateMedia({ reducedMotion: 'reduce' }); // resting state, no mid-fade capture
  await login(page); // login at desktop viewport first; the mobile shell hides the desktop nav
  await page.setViewportSize({ width: 393, height: 852 });
  await shot(page, 'overview-mobile', p);

  // Command palette first (header trigger is clear while the mobile nav is closed).
  await page.getByRole('button', { name: 'Open command palette' }).click();
  await page.getByRole('dialog', { name: 'Command palette' }).waitFor();
  await shot(page, 'command-palette-mobile', p);
  await page.keyboard.press('Escape');

  // Mobile navigation overlay, then the workspace switcher within it.
  await page.getByRole('button', { name: 'Open menu' }).click();
  const nav = page.getByRole('dialog', { name: 'Navigation menu' });
  await nav.waitFor();
  await shot(page, 'navigation-mobile', p);

  await nav.getByRole('button', { name: /Current workspace:/ }).click();
  await page.getByRole('dialog', { name: 'Switch workspace' }).waitFor();
  await shot(page, 'workspace-switcher-mobile', p);
});
