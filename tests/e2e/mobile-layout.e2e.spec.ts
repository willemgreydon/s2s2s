import { test, expect, type Page } from '@playwright/test';
import { login } from './helpers';

// Experience upgrade — verify & polish pass. Regression guards for the production
// screenshot defects (§03/§06/§31): no horizontal viewport overflow, no clipped or
// overlapping header controls, composer actions reachable. Drives the real UI against
// the disposable DB; no OAuth, no provider traffic.

// Brief §26 reference widths (iPhone 14 Pro = 393 primary).
const WIDTHS = [320, 375, 390, 393, 430];

/** The page must not scroll horizontally (1px tolerance for sub-pixel rounding). */
async function assertNoHorizontalOverflow(page: Page, where: string) {
  const overflow = await page.evaluate(() => {
    const d = document.documentElement;
    return { scroll: d.scrollWidth, client: d.clientWidth };
  });
  expect(overflow.scroll, `horizontal overflow at ${where} (scrollWidth ${overflow.scroll} > clientWidth ${overflow.client})`)
    .toBeLessThanOrEqual(overflow.client + 1);
}

/** Every element must stay within the viewport's right edge (no clipped controls). */
async function assertNoRightClip(page: Page, selector: string, where: string) {
  const els = page.locator(selector);
  const count = await els.count();
  for (let i = 0; i < count; i++) {
    const el = els.nth(i);
    if (!(await el.isVisible())) continue;
    const box = await el.boundingBox();
    const vw = page.viewportSize()!.width;
    if (box) {
      expect(box.x + box.width, `"${selector}" #${i} clipped at right edge (${where})`).toBeLessThanOrEqual(vw + 1);
      expect(box.x, `"${selector}" #${i} starts off-screen left (${where})`).toBeGreaterThanOrEqual(-1);
    }
  }
}

test('mobile shell: no horizontal overflow or clipped header controls across reference widths', async ({ page }) => {
  await login(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 852 });
    await assertNoHorizontalOverflow(page, `overview @${width}px`);
    // Header: brand, workspace selector, refresh, New signal — none may clip or overflow.
    await assertNoRightClip(page, '.topbar > *', `topbar @${width}px`);
    await assertNoRightClip(page, '.top-actions > *', `top-actions @${width}px`);
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
  }
});

test('mobile shell: key views render without horizontal overflow @393px', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 393, height: 852 });
  const menu = page.getByRole('button', { name: 'Open menu' });
  for (const view of ['Channels', 'Calendar', 'Flow', 'Studio', 'Library', 'Settings']) {
    await menu.click();
    const dialog = page.getByRole('dialog', { name: 'Navigation menu' });
    await dialog.getByRole('button', { name: view, exact: true }).click();
    await expect(dialog).toBeHidden();
    await assertNoHorizontalOverflow(page, `${view} @393px`);
  }
});

test('mobile composer: fits viewport and primary actions are reachable @393px', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.getByRole('button', { name: 'New signal' }).click();

  const dialog = page.getByRole('dialog', { name: 'Compose signal' });
  await expect(dialog).toBeVisible();
  await assertNoHorizontalOverflow(page, 'composer @393px');

  // The dialog itself must not exceed the viewport width.
  const box = await dialog.boundingBox();
  expect(box!.width, 'composer wider than viewport').toBeLessThanOrEqual(393 + 1);

  // Primary actions must be reachable (scrollable into view within the dialog).
  const save = dialog.getByRole('button', { name: /Save draft/ });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeVisible();
});
