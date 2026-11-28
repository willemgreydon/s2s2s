import { expect, type Page } from '@playwright/test';
import { ADMIN_EMAIL, ADMIN_PASSWORD } from './fixtures';

/** Sign in through the real login form and land on the dashboard. */
export async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: /Enter workspace/ }).click();
  await page.waitForURL('**/app**');
  // Dashboard has finished its first /api/state load once the nav is present.
  await expect(page.getByRole('button', { name: 'Library' })).toBeVisible();
}

/** Switch to a view via the primary header navigation. Scoped to the nav landmark
 *  so it is unambiguous even when a view (e.g. Overview) offers its own quick-links. */
export async function goToView(page: Page, label: string) {
  await page.getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: label, exact: true }).click();
}
