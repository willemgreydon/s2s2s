/**
 * EXP-05B visual-evidence capture for the public landing (§04/§16/§18).
 * Boots the already-built app with `next start` on an isolated port (never the
 * operator's dev server) and captures the required viewports, the interactive
 * S1/S2/S3 lifecycle states and a reduced-motion static state, in Chromium and
 * WebKit. Decorative only — no DB, no auth. Run: `npx tsx scripts/capture-landing.ts`.
 */
import { chromium, webkit, type Browser } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const PORT = 3333;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = join(process.cwd(), 'docs/implementation/exp-05/evidence');
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { w: 1440, h: 900 }, { w: 1920, h: 1080 }, { w: 768, h: 1024 }, { w: 393, h: 852 },
];

async function waitForServer(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start');
}

async function captureEngine(name: string, browser: Browser) {
  const shot = async (p: import('@playwright/test').Page, file: string, full: boolean) =>
    p.screenshot({ path: join(OUT, `exp05b-${name}-${file}.png`), fullPage: full });

  // Scroll through so IntersectionObserver reveal fires on every section, then
  // return to top — otherwise a fullPage capture stitches armed (hidden) sections.
  const revealAll = async (p: import('@playwright/test').Page) => {
    await p.evaluate(async () => {
      const step = window.innerHeight * 0.8;
      for (let y = 0; y <= document.body.scrollHeight; y += step) {
        window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0); await new Promise((r) => setTimeout(r, 200));
    });
  };

  for (const { w, h } of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await shot(page, `hero-${w}x${h}`, false);
    await revealAll(page);
    await shot(page, `full-${w}x${h}`, true);
    await page.close();
  }

  // Interactive lifecycle states at desktop (click S2, then S3).
  const lp = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await lp.goto(BASE, { waitUntil: 'networkidle' });
  await lp.getByRole('tab', { name: /Synthesis/ }).click();
  await lp.getByRole('heading', { level: 2, name: /source, through synthesis/ }).scrollIntoViewIfNeeded();
  await lp.getByRole('tab', { name: /Synthesis/ }).scrollIntoViewIfNeeded();
  await shot(lp, 'lifecycle-S2-1440x900', false);
  await lp.getByRole('tab', { name: /Social/ }).click();
  await shot(lp, 'lifecycle-S3-1440x900', false);
  await lp.close();

  // Reduced-motion static state (desktop full page) + axe scan on that state (§17).
  // axe requires a page from an explicit context (its multi-frame finishRun).
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const rm = await ctx.newPage();
  await rm.goto(BASE, { waitUntil: 'networkidle' });
  await revealAll(rm);
  await shot(rm, 'reduced-motion-1440x900', true);
  const scan = await new AxeBuilder({ page: rm })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const serious = scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const lesser = scan.violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical');
  console.log(`axe[${name}]: ${serious.length} serious/critical, ${lesser.length} moderate/minor` +
    (scan.violations.length ? ` — ${scan.violations.map((v) => `${v.impact}:${v.id}`).join(', ')}` : ''));
  if (serious.length) for (const v of serious) console.log(`  [${v.impact}] ${v.id}: ${v.help} → ${v.nodes.map((n) => n.target).join(' ; ')}`);
  await ctx.close();
}

// Bounded, honest perf probe (§15): drive synthetic pointer moves over the hero
// for ~2.4s and sample real rAF frame intervals + long tasks (>50ms). Reports
// measured numbers only — no fabricated FPS. Run with motion on vs reduced.
async function measurePerf(browser: Browser, reduced: boolean) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // Passed as a STRING so tsx/esbuild does not inject its __name helper into the
  // in-page function (that helper is undefined in the browser).
  const probe = `new Promise((resolve) => {
    var intervals = [], longTasks = 0, last = performance.now();
    var po = new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { if (e.duration > 50) longTasks++; }); });
    try { po.observe({ entryTypes: ['longtask'] }); } catch (e) {}
    var start = performance.now();
    requestAnimationFrame(function tick() {
      var n = performance.now(); intervals.push(n - last); last = n;
      var x = 400 + 500 * Math.abs(((n / 1000) % 2) - 1);
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: 300 }));
      if (n - start < 2400) requestAnimationFrame(tick);
      else {
        po.disconnect();
        var s = intervals.slice().sort(function (a, b) { return a - b; });
        var sum = intervals.reduce(function (a, b) { return a + b; }, 0);
        resolve({ avgMs: +(sum / intervals.length).toFixed(2), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2), frames: intervals.length, longTasks: longTasks });
      }
    });
  })`;
  const r = await page.evaluate(probe) as { avgMs: number; p95Ms: number; frames: number; longTasks: number };
  await ctx.close();
  console.log(`perf[${reduced ? 'reduced' : 'motion'}]: avg frame ${r.avgMs}ms, p95 ${r.p95Ms}ms, ${r.frames} frames/2.4s, ${r.longTasks} long tasks`);
}

async function main() {
  const server = spawn('npx', ['next', 'start', '-p', String(PORT)], {
    cwd: process.cwd(), stdio: 'ignore', env: { ...process.env },
  });
  try {
    await waitForServer();
    for (const [name, launcher] of [['chromium', chromium], ['webkit', webkit]] as const) {
      const browser = await launcher.launch();
      await captureEngine(name, browser);
      if (name === 'chromium') { await measurePerf(browser, false); await measurePerf(browser, true); }
      await browser.close();
      console.log(`captured ${name}`);
    }
  } finally {
    server.kill('SIGTERM');
  }
}

main().then(() => { console.log('done'); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
