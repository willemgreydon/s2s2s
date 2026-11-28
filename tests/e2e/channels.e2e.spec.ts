import { test, expect } from '@playwright/test';
import { login, goToView } from './helpers';
import { TEST_ENCRYPTION_KEY } from './fixtures';

// Channels smoke (Task U). No OAuth, no provider traffic: verifies navigation,
// provider configuration states, the connect affordance, and secret-free UI.
// OAuth-dependent interactions (discovered-account selection, reauthorization,
// disconnection) require seeded provider transactions and are covered by the
// provider-auth integration suite, not this no-network smoke.
test('channels: provider states render, connect affordance present, no secrets leaked', async ({ page }) => {
  await login(page);
  await goToView(page, 'Channels');

  await expect(page.getByRole('heading', { name: 'Connected channels' })).toBeVisible();
  // The three starter providers are presented with an honest capability state.
  await expect(page.getByRole('heading', { name: 'Facebook Pages' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Instagram' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'LinkedIn' })).toBeVisible();
  // Supported providers expose a connect control (OWNER has channels.manage).
  await expect(page.getByRole('link', { name: /Connect Facebook Pages/ })).toBeVisible();

  // No secret ever reaches the DOM.
  const body = await page.locator('body').innerText();
  expect(body).not.toContain(TEST_ENCRYPTION_KEY);
  expect(body.toLowerCase()).not.toContain('access_token');
  expect(body).not.toContain('client_secret');
});
