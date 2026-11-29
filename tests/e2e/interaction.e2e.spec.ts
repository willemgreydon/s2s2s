import { test, expect, type Page } from '@playwright/test';
import { login } from './helpers';

// EXP-02/03 Phase 2 — interaction regression for the new spatial primitives:
// workspace switcher, command palette, floating-surface positioning, keyboard
// dismissal, focus restoration, reduced motion. Drives the real UI against the
// disposable DB; no OAuth, no provider traffic.

async function assertNoHorizontalOverflow(page: Page, where: string) {
  const o = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(o.scroll, `horizontal overflow at ${where}`).toBeLessThanOrEqual(o.client + 1);
}

test('workspace switcher: opens, marks the active workspace, Escape restores focus', async ({ page }) => {
  await login(page);
  const trigger = page.getByRole('button', { name: /Current workspace:/ });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const pop = page.getByRole('dialog', { name: 'Switch workspace' });
  await expect(pop).toBeVisible();
  const options = pop.getByRole('option');
  await expect(options.first()).toBeVisible();
  // Exactly one option is the current workspace.
  await expect(pop.locator('[role="option"][aria-selected="true"]')).toHaveCount(1);

  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expect(trigger).toBeFocused(); // focus restored to the opener
});

test('workspace switcher: selecting a different workspace updates the trigger', async ({ page }) => {
  await login(page);
  const trigger = page.getByRole('button', { name: /Current workspace:/ });
  await trigger.click();
  const options = page.getByRole('dialog', { name: 'Switch workspace' }).getByRole('option');
  const count = await options.count();
  test.skip(count < 2, 'seed has a single workspace — nothing to switch to');

  const target = page.getByRole('dialog', { name: 'Switch workspace' }).locator('[role="option"][aria-selected="false"]').first();
  const name = (await target.locator('.ws-option-name').textContent())?.trim() ?? '';
  await target.click();
  await expect(page.getByRole('button', { name: /Current workspace:/ })).toContainText(name.slice(0, 6));
});

test('command palette: Cmd/Ctrl+K opens, filters, Enter navigates, focus restored', async ({ page }) => {
  await login(page);

  // Open via the visible header trigger so the opener is deterministic for focus restore.
  const trigger = page.getByRole('button', { name: 'Open command palette' });
  await trigger.click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('combobox')).toBeFocused();

  // Case-insensitive, immediate filtering down to a real navigation command.
  await palette.getByRole('combobox').fill('calendar');
  const opts = palette.getByRole('option');
  await expect(opts.first()).toContainText(/Calendar/i);

  // Arrow + Enter executes → navigates to the Calendar view.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Publication calendar');

  // Keyboard shortcut opens it too; Escape closes and restores focus to the trigger.
  await trigger.focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('command palette: empty-state message and no horizontal overflow @393px', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.getByRole('button', { name: 'Open command palette' }).click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await assertNoHorizontalOverflow(page, 'palette open @393px');

  await palette.getByRole('combobox').fill('zzzznotacommand');
  await expect(palette.getByText(/No command matches/)).toBeVisible();
  // Surface stays within the viewport.
  const box = await palette.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(393 + 1);
  expect(box!.x).toBeGreaterThanOrEqual(-1);
});

test('reduced motion: palette is fully functional with animations disabled', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await login(page);
  await page.getByRole('button', { name: 'Open command palette' }).click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox').fill('overview');
  await expect(palette.getByRole('option').first()).toBeVisible();
});
