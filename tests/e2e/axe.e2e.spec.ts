import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { login, goToView, seedEditorial } from './helpers';

// EXP-04.2 §5 — automated accessibility gate. Scans each surface only once it has
// reached a stable rendered state (dialogs awaited, seeded content present). Serious
// and critical WCAG 2.1 A/AA violations fail the build. This is an automated floor,
// NOT a claim of full WCAG conformance (manual audit still required — see report).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** Fail only on serious/critical issues; log any moderate/minor for manual follow-up. */
async function expectNoSeriousViolations(scan: Awaited<ReturnType<AxeBuilder['analyze']>>, where: string) {
  const serious = scan.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  if (serious.length) {
    const summary = serious.map(v => `  [${v.impact}] ${v.id}: ${v.help}\n` +
      v.nodes.map(n => `     target=${n.target} data=${JSON.stringify(n.any?.map(a => a.data) ?? [])}\n       html=${n.html}`).join('\n')).join('\n');
    throw new Error(`axe found ${serious.length} serious/critical violation(s) on ${where}:\n${summary}`);
  }
  const lesser = scan.violations.filter(v => v.impact !== 'serious' && v.impact !== 'critical');
  if (lesser.length) console.log(`axe: ${lesser.length} moderate/minor issue(s) on ${where} (manual follow-up): ${lesser.map(v => v.id).join(', ')}`);
}

test('a11y: overview, studio, composer', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // stable, non-animating state for the scan (§5)
  await login(page);
  await seedEditorial(page);

  // Overview (default view after login).
  await goToView(page, 'Overview');
  await expect(page.getByRole('heading', { name: 'Signal intelligence' })).toBeVisible();
  await expectNoSeriousViolations(await new AxeBuilder({ page }).withTags(TAGS).analyze(), 'overview');

  // Studio with seeded records.
  await goToView(page, 'Studio');
  await expect(page.getByRole('heading', { name: 'Autumn product launch' })).toBeVisible();
  await expectNoSeriousViolations(await new AxeBuilder({ page }).withTags(TAGS).analyze(), 'studio');

  // Composer dialog — scope the scan to the open dialog so it is the focus of the gate.
  await page.getByRole('button', { name: 'New signal' }).click();
  const composer = page.getByRole('dialog', { name: 'Compose signal' });
  await expect(composer).toBeVisible();
  await composer.getByLabel('Title').fill('Accessibility pass');
  await composer.getByLabel(/Caption/).fill('A caption so the live preview renders real content for the scan.');
  await expectNoSeriousViolations(
    await new AxeBuilder({ page }).include('[role="dialog"][aria-label="Compose signal"]').withTags(TAGS).analyze(),
    'composer');
});

test('a11y: public landing + lifecycle keyboard (EXP-05B §17)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // stable, non-animating state for the scan (§5)
  await page.goto('/'); // public landing — no login / DB needed
  await expect(page.getByRole('heading', { level: 1, name: /Everything/ })).toBeVisible();
  await expectNoSeriousViolations(await new AxeBuilder({ page }).withTags(TAGS).analyze(), 'public landing');

  // Interactive S1/S2/S3 lifecycle: roving-tabindex tablist, arrow-key selection.
  const tablist = page.getByRole('tablist', { name: 'The signal lifecycle' });
  await expect(tablist).toBeVisible();
  await page.getByRole('tab', { name: /Source/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /Synthesis/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: /Synthesis/ })).toBeVisible();
});

test('a11y: workspace switcher and command palette', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // stable, non-animating state for the scan (§5)
  await login(page);

  await page.getByRole('button', { name: /Current workspace:/ }).click();
  await expect(page.getByRole('dialog', { name: 'Switch workspace' })).toBeVisible();
  await expectNoSeriousViolations(
    await new AxeBuilder({ page }).include('[role="dialog"]').withTags(TAGS).analyze(), 'workspace switcher');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Open command palette' }).click();
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await expectNoSeriousViolations(
    await new AxeBuilder({ page }).include('[role="dialog"]').withTags(TAGS).analyze(), 'command palette');
});
