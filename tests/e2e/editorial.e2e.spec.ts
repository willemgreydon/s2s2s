import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { login, goToView, seedEditorial } from './helpers';

// EXP-04.2 visual evidence — Studio + Composer at desktop and iPhone 14 Pro
// (393×852), reduced motion, deterministic seeded content. Run twice with
// SHOT_TAG=before (baseline) and SHOT_TAG=after to produce a true comparison.
const TAG = process.env.SHOT_TAG || 'after';
const DIR = join(process.cwd(), 'tests', 'e2e', '__screens__', TAG);
mkdirSync(DIR, { recursive: true });
const shot = (page: Page, name: string, project: string, fullPage = true) =>
  page.screenshot({ path: join(DIR, `${project}-${name}.png`), fullPage });

async function fillComposer(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Compose signal' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Title').fill('Autumn product launch');
  await dialog.getByLabel(/Caption/).fill(
    'The new release ships Thursday. A quieter interface, faster review, and a publication log you can actually trust — every receipt verified before anything goes live.');
  await dialog.getByLabel(/Hashtags/).fill('#productlaunch #designops #release');
  // Assert on an always-visible field (the mobile composer defaults to the Edit
  // pane, so the live preview may be collapsed).
  await expect(dialog.getByLabel('Title')).toHaveValue('Autumn product launch');
  return dialog;
}

test('studio + composer: desktop', async ({ page }, info) => {
  const p = info.project.name;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedEditorial(page);

  await goToView(page, 'Studio');
  await expect(page.getByRole('heading', { name: 'Autumn product launch' })).toBeVisible();
  await shot(page, 'studio-desktop', p);

  await page.getByRole('button', { name: 'New signal' }).click();
  await fillComposer(page);
  await shot(page, 'composer-desktop', p, false);
});

test('studio + composer: mobile 393x852', async ({ page }, info) => {
  const p = info.project.name;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await login(page); // desktop nav first; mobile shell hides it
  await seedEditorial(page);
  await page.setViewportSize({ width: 393, height: 852 });

  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.click();
  await page.getByRole('dialog', { name: 'Navigation menu' })
    .getByRole('button', { name: 'Studio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Autumn product launch' })).toBeVisible();
  await shot(page, 'studio-mobile', p);

  await page.getByRole('button', { name: 'New signal' }).click();
  const dialog = await fillComposer(page);
  await shot(page, 'composer-mobile', p); // Edit pane (default)
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  // The caption also lives in the (now-hidden) textarea, so scope to the preview pane.
  await expect(dialog.locator('.channel-preview').first()).toBeVisible();
  await shot(page, 'composer-mobile-preview', p);
});
