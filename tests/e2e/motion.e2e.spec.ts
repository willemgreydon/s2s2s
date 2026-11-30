import { test, expect, type Page } from '@playwright/test';
import { login, goToView } from './helpers';
import { MOTION_STORAGE_KEY } from '../../components/brand/signal-engine/motion';

// Motion preference control — browser regression (M06.03 §04). The pure resolution
// logic is covered in tests/signal-engine.test.ts; this verifies the real control:
// the four modes are reachable, the choice persists across a reload, and the same
// control is reachable by an authenticated user from Settings.

const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), MOTION_STORAGE_KEY);

test('public footer: every mode is selectable and persists across reload', async ({ page }) => {
  await page.goto('/');
  const group = page.getByRole('group', { name: 'Motion' });
  await expect(group).toBeVisible();

  // All four documented modes are present.
  for (const name of ['System', 'Full', 'Reduced', 'Off']) {
    await expect(group.getByRole('radio', { name, exact: true })).toBeVisible();
  }

  // Pick a non-default mode; it applies immediately (radio becomes checked) and
  // is written to storage under the stable key.
  await group.getByRole('radio', { name: 'Off', exact: true }).check();
  await expect(group.getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  expect(await stored(page)).toBe('off');

  // Persistence after reload: the stored choice is re-applied, not reset to default.
  await page.reload();
  await expect(group.getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  expect(await stored(page)).toBe('off');
});

test('public footer: Reduced is honored and distinct from Off', async ({ page }) => {
  await page.goto('/');
  const group = page.getByRole('group', { name: 'Motion' });
  await group.getByRole('radio', { name: 'Reduced', exact: true }).check();
  await page.reload();
  await expect(group.getByRole('radio', { name: 'Reduced', exact: true })).toBeChecked();
  expect(await stored(page)).toBe('reduced');
});

test('authenticated users reach the same control from Settings', async ({ page }) => {
  await login(page);
  await goToView(page, 'Settings');
  const group = page.getByRole('group', { name: 'Motion' });
  await expect(group).toBeVisible();
  await group.getByRole('radio', { name: 'Full', exact: true }).check();
  await expect(group.getByRole('radio', { name: 'Full', exact: true })).toBeChecked();
  expect(await stored(page)).toBe('full');
});
