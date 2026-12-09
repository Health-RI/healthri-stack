import { test, expect } from '@playwright/test';
import { installFakeBackend } from './support/fake-backend';

/**
 * Full-page screenshots of key signed-in pages, in both palettes (the `light`/`dark` projects in
 * `playwright.visual.config.mts`), against the fake backend in `support/fake-backend.ts`. A
 * failure means a page *looks* different from its committed baseline in `__screenshots__/`,
 * intended or not. If intended, regenerate the baselines in the pinned Playwright image (see the
 * `e2e-playwright-testing` skill) and commit them with the change, so the PR diff shows the
 * before/after images side by side.
 */
const PAGES = [
  { name: 'schemas', path: '/schemas', ready: 'DCAT-AP Dataset' },
  {
    name: 'resources',
    path: '/resources',
    ready: 'https://metadata-point.example.org/resource/cohort-study',
  },
  { name: 'search', path: '/search', ready: 'Search' },
] as const;

for (const { name, path, ready } of PAGES) {
  test(`${name} looks the same as its baseline`, async ({ page }) => {
    const unhandled = await installFakeBackend(page);

    await page.goto(path);
    // The fake login ends with a redirect back to the app, so wait for the page itself, not the
    // first navigation: its fixture data (or heading) proves the signed-in page has rendered.
    await expect(page.getByText(ready, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Loading/)).toHaveCount(0);
    // No hover state in the baseline, and no half-loaded image.
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete));

    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
    expect(unhandled, 'requests the fake backend does not answer').toEqual([]);
  });
}
