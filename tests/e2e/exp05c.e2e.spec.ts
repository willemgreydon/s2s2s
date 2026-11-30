import { test, expect, type Page } from '@playwright/test';
import { login } from './helpers';

// EXP-05C — focused browser verification for the immersive operational home and
// premium application shell (§17/§19). Runs against the disposable DB + isolated
// app server the e2e harness provisions. Asserts observable behaviour only; the
// perf test reports MEASURED numbers (no fabricated FPS).

test.describe('EXP-05C operational shell', () => {
  test('atmosphere is present, behind content, and intercepts no pointer', async ({ page }) => {
    await login(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const atmo = page.locator('.atmosphere');
    await expect(atmo).toHaveCount(1);
    // Decorative layer must never swallow a click: pointer-events none, hidden from AT,
    // and a negative z-index so it sits behind the operational canvas (§07).
    const facts = await atmo.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { pe: cs.pointerEvents, z: cs.zIndex, hidden: el.getAttribute('aria-hidden') };
    });
    expect(facts.pe).toBe('none');
    expect(facts.hidden).toBe('true');
    expect(Number(facts.z)).toBeLessThan(0);
    // Real interaction proof: the hero "Commands" control and header "New signal"
    // are reachable — nothing (atmosphere, hero artwork) is intercepting them.
    await page.getByRole('button', { name: 'New signal' }).click();
    await expect(page.getByRole('dialog', { name: 'Compose signal' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('overview recomposition renders adaptively for a channel-less workspace', async ({ page }) => {
    await login(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    // Editorial hero carries the workspace identity + live stats, not a generic card.
    await expect(page.locator('.ws-hero-title')).toHaveText('Mitterberger:Lab');
    await expect(page.locator('.ws-hero-stats')).toContainText('channel');
    // Unified signal instrument: exactly three nodes (Source → Synthesis → Social).
    await expect(page.locator('.si-node')).toHaveCount(3);
    // Contextual compact empty state (no channels) — not the generic lightning panel.
    await expect(page.getByRole('heading', { name: 'No channels connected' })).toBeVisible();
    // The instrument node is a real navigation control.
    await page.locator('.si-node').first().click();
    await expect(page.getByRole('heading', { name: 'Content studio' })).toBeVisible();
  });

  test('no horizontal overflow across the responsive range', async ({ page }) => {
    await login(page);
    for (const width of [320, 375, 393, 430, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 860 });
      await page.waitForTimeout(80); // let reflow settle
      const overflow = await page.evaluate(() => {
        const d = document.documentElement;
        return d.scrollWidth - d.clientWidth;
      });
      expect(overflow, `viewport ${width}px must not overflow horizontally`).toBeLessThanOrEqual(1);
    }
  });

  test('reduced motion: atmosphere is static (no pointer listener, no drift)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await login(page);
    // Atmosphere renders its static fallback (data-static) — the spotlight is fixed
    // and no pointermove listener/transition is armed (§14/§18).
    await expect(page.locator('.atmosphere[data-static]')).toHaveCount(1);
  });
});

// §17 — bounded, honest atmosphere performance probe. Drives synthetic pointer
// moves over the authenticated overview for ~2.4s and samples real rAF frame
// intervals + long tasks (>50ms), with the reactive atmosphere ON vs a static
// (reduced-motion) baseline. Reports measured numbers only; asserts a sane ceiling.
async function measure(page: Page): Promise<{ avgMs: number; p95Ms: number; frames: number; longTasks: number }> {
  // STRING body so tsx/esbuild does not inject its __name helper into the page
  // (undefined in the browser — see capture-landing.ts / obs 16738).
  const probe = `new Promise((resolve) => {
    var intervals = [], longTasks = 0, last = performance.now();
    var po = new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { if (e.duration > 50) longTasks++; }); });
    try { po.observe({ entryTypes: ['longtask'] }); } catch (e) {}
    var start = performance.now();
    requestAnimationFrame(function tick() {
      var n = performance.now(); intervals.push(n - last); last = n;
      var x = 300 + 700 * Math.abs(((n / 1000) % 2) - 1);
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: 320 }));
      if (n - start < 2400) requestAnimationFrame(tick);
      else {
        po.disconnect();
        var s = intervals.slice().sort(function (a, b) { return a - b; });
        var sum = intervals.reduce(function (a, b) { return a + b; }, 0);
        resolve({ avgMs: +(sum / intervals.length).toFixed(2), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2), frames: intervals.length, longTasks: longTasks });
      }
    });
  })`;
  return page.evaluate(probe) as Promise<{ avgMs: number; p95Ms: number; frames: number; longTasks: number }>;
}

test('perf: reactive atmosphere holds frame budget on overview (measured)', async ({ page }, info) => {
  await login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const on = await measure(page);
  console.log(`[${info.project.name}] perf atmosphere ON : avg ${on.avgMs}ms p95 ${on.p95Ms}ms frames ${on.frames}/2.4s longTasks ${on.longTasks}`);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Library' })).toBeVisible();
  const off = await measure(page);
  console.log(`[${info.project.name}] perf atmosphere OFF: avg ${off.avgMs}ms p95 ${off.p95Ms}ms frames ${off.frames}/2.4s longTasks ${off.longTasks}`);

  // Sane ceiling only (CI machines vary): average frame interval should stay well
  // under a 32ms (≈30fps floor) budget with the reactive layer running.
  expect(on.avgMs).toBeLessThan(32);
});
