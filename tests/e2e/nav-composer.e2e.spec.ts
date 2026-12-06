import { test, expect } from '@playwright/test';
import { login } from './helpers';

// Experience upgrade pass 03 — dialog correctness + composer robustness.
// No OAuth, no provider traffic: drives the real UI against the disposable DB.

test('mobile nav: opens as labelled dialog, Escape dismisses + restores focus, selecting a view navigates', async ({ page }) => {
  await login(page);                               // nav-bar is desktop-only; log in before shrinking
  await page.setViewportSize({ width: 390, height: 844 });

  const menu = page.getByRole('button', { name: 'Open menu' });
  await expect(menu).toBeVisible();
  await menu.click();

  const dialog = page.getByRole('dialog', { name: 'Navigation menu' });
  await expect(dialog).toBeVisible();

  // Escape dismisses and focus returns to the control that opened it.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();

  // Choosing a destination closes the overlay and navigates.
  await menu.click();
  await dialog.getByRole('button', { name: 'Calendar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Publication calendar' })).toBeVisible();
});

test('composer: preview reflects content + honest length limit, failed save preserves input, real save persists', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'New signal' }).click();

  const dialog = page.getByRole('dialog', { name: 'Compose signal' });
  await expect(dialog).toBeVisible();

  // Unique per invocation: prevents cross-project DB contamination when chromium
  // and webkit share the same disposable database in the same playwright run.
  const draftTitle = `E2E composer draft ${Date.now()}`;
  await dialog.getByLabel('Title').fill(draftTitle);
  await dialog.getByLabel(/Caption/).fill('Hello from the editorial studio');
  // The live preview reflects the entered caption (one card per selected channel).
  await expect(dialog.getByText('Hello from the editorial studio').first()).toBeVisible();

  // Honest per-platform length feedback: select X (280) and exceed it.
  await dialog.locator('.channel-chips button', { hasText: 'X' }).click();
  await dialog.getByLabel(/Caption/).fill('x'.repeat(300));
  await expect(dialog.getByText('300 / 280')).toBeVisible();
  await expect(dialog.getByText(/over limit/)).toBeVisible();

  // A failed save keeps the modal open, shows an in-dialog error, and preserves input.
  // Fulfill with a 500 rather than route.abort(): Playwright answers the request
  // itself, so it is NEVER forwarded to the server (WebKit's abort still delivers
  // the body, which would leak a phantom draft and double the Studio listing).
  await page.route('**/api/content', route => route.fulfill({
    status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated server failure' }),
  }));
  await dialog.getByRole('button', { name: /Save draft/ }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Title')).toHaveValue(draftTitle);
  await page.unroute('**/api/content');

  // The real API persists the draft: success notice + EXACTLY ONE record in Studio
  // (count asserts the intended interaction and still catches a real duplicate).
  await dialog.getByLabel(/Caption/).fill('Final caption for the draft');
  await dialog.getByRole('button', { name: /Save draft/ }).click();
  await expect(page.getByText('Draft created. Review before scheduling.')).toBeVisible();
  await expect(page.getByRole('heading', { name: draftTitle })).toHaveCount(1);
});
