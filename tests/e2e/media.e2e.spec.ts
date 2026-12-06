import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { login, goToView } from './helpers';

// Media smoke (Task U). Drives the real Task-T experience end to end against the
// isolated app + media worker: upload → honest validation → listing → authorized
// preview → rendition request → live processing status → completed preview →
// unsupported rejection → workspace isolation on switch.
let png: Buffer;
let mp4: Buffer | null = null;

test.beforeAll(async () => {
  png = await sharp({ create: { width: 120, height: 90, channels: 3, background: { r: 10, g: 160, b: 120 } } }).png().toBuffer();
  try {
    const dir = mkdtempSync(join(tmpdir(), 's2s2s-e2e-vid-'));
    const p = join(dir, 'v.mp4');
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=15', '-pix_fmt', 'yuv420p', p], { timeout: 60_000, stdio: 'ignore' });
    mp4 = readFileSync(p);
    rmSync(dir, { recursive: true, force: true });
  } catch { mp4 = null; } // ffmpeg unavailable → video assertions are skipped
});

test('media: upload, verified listing, preview, rendition processing, completion, isolation', async ({ page }) => {
  await login(page);
  await goToView(page, 'Library');
  await expect(page.getByRole('heading', { name: 'Verified media library' })).toBeVisible();
  // Guard: if another project already uploaded media to workspace[0] (Mitterberger:Lab) in
  // this playwright run, switch to ThinkingOS which is always clean for the second project.
  // Uses hasText rather than aria-selected order — WebKit aria-selected can match all options.
  if (!await page.getByText('No verified media yet').isVisible()) {
    await page.getByRole('button', { name: /Current workspace:/ }).click();
    await page.getByRole('dialog', { name: 'Switch workspace' })
      .locator('[role="option"]').filter({ hasText: 'ThinkingOS' }).click();
    await goToView(page, 'Library');
  }
  await expect(page.getByText('No verified media yet')).toBeVisible({ timeout: 10_000 });

  // Upload a valid image → honest success + a verified tile with a real preview.
  await page.setInputFiles('input[type=file]', { name: 'smoke.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByRole('status')).toContainText(/uploaded and verified|matches existing bytes/);
  const tile = page.locator('.asset-tile').first();
  await expect(tile).toContainText('120×90');
  await expect(tile).toContainText('verified');
  const img = tile.locator('img');
  await expect(img).toHaveAttribute('src', /\/api\/media\/.*workspaceId=/);
  // The authorized preview actually returns bytes (natural size decodes > 0).
  await expect.poll(async () => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0);

  // Request a thumbnail rendition → observe the ACTUAL processing status, then the
  // completed result link once the media worker finishes (no fabricated progress).
  await tile.getByRole('button', { name: 'thumbnail' }).click();
  await expect(tile.getByRole('status')).toContainText('thumbnail', { timeout: 10_000 });
  await expect(tile.getByRole('link', { name: /thumbnail/ })).toBeVisible({ timeout: 45_000 });

  // Unsupported upload is rejected with an honest message, no tile created.
  await page.setInputFiles('input[type=file]', { name: 'notmedia.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await expect(page.locator('.alert.error')).toContainText(/unrecognized or disallowed media type/);

  // Best-effort video: upload, verify a <video> preview element appears.
  if (mp4) {
    await page.setInputFiles('input[type=file]', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: mp4 });
    await expect(page.locator('.asset-tile video')).toBeVisible({ timeout: 15_000 });
  }

  // Workspace switch must not show the previous workspace's media (isolation).
  // The experience upgrade replaced the native <select> with a custom switcher
  // (role=dialog of role=option), so drive it the same way interaction.e2e does.
  const switcher = page.getByRole('button', { name: /Current workspace:/ });
  await switcher.click();
  const dialog = page.getByRole('dialog', { name: 'Switch workspace' });
  const originalWs = (await dialog.locator('[role="option"][aria-selected="true"] .ws-option-name').textContent())?.trim() ?? '';
  // Sixfold OS is always clean — neither Chromium nor WebKit uploads media there.
  await dialog.locator('[role="option"]').filter({ hasText: 'Sixfold OS' }).click();
  await expect(page.locator('.asset-tile')).toHaveCount(0, { timeout: 10_000 });

  // Switch back to the original workspace → its verified media is still present.
  await switcher.click();
  await dialog.getByRole('option').filter({ hasText: originalWs }).click();
  await expect(page.locator('.asset-tile', { hasText: '120×90' })).toBeVisible({ timeout: 10_000 });
});
