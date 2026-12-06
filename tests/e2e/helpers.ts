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

/** Deterministic editorial content for visual-evidence capture (EXP-04.2). Creates
 *  varied drafts through the REAL backend (POST /api/content), via same-origin fetch
 *  inside the page so the enforced-same-origin CSRF check passes and the session
 *  cookie rides along. Approval/scheduling is intentionally NOT seeded: it requires a
 *  connected publishable account (OAuth), which is out of this milestone's scope — so
 *  the fixture is the honest state of a fresh, channel-less workspace. No media is
 *  fabricated; no provider traffic. */
export async function seedEditorial(page: Page) {
  const result = await page.evaluate(async () => {
    const state = await (await fetch('/api/state', { cache: 'no-store' })).json();
    const workspaceId: string = state.workspaces[0].id;
    // Idempotent: tests in one project invocation share the DB, so seed only once.
    if (state.contents?.some((c: { workspace_id: string; title: string }) =>
      c.workspace_id === workspaceId && c.title === 'Autumn product launch')) return 0;
    const drafts = [
      { title: 'Autumn product launch', caption: 'The new release ships Thursday. A quieter interface, faster review, and a publication log you can actually trust — every receipt verified before anything is marked live.', hashtags: 'productlaunch designops release automation' },
      { title: 'Weekly design digest', caption: 'Five things from the studio this week: refined draft cards, an editorial composer, and a calmer graphite surface. Read it in two minutes.', hashtags: 'design weeklydigest studio' },
      { title: 'Behind the studio', caption: 'A short look at how a signal becomes a scheduled post — source, synthesis, social — without a single fabricated metric.', hashtags: 'behindthescenes craft' },
      { title: 'Year-end retrospective', caption: 'What we shipped, what we cut, and what we learned building a publishing tool that refuses to lie about delivery. A long read for the people who care about the details.', hashtags: 'retrospective product trust publishing engineering' },
    ];
    const ids: string[] = [];
    for (const d of drafts) {
      const r = await fetch('/api/content', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, ...d }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error('seed content failed: ' + (j.error || r.status));
      ids.push(j.id ?? j.content?.id);
    }
    return ids.length;
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Library' })).toBeVisible();
  return result;
}
