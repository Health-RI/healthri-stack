import { defineConfig } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4200';

/**
 * Screenshot-regression config, deliberately separate from `playwright.config.mts`: a pixel
 * comparison is only meaningful when the baseline and the run render with the exact same browser
 * build and fonts, so these specs only ever run inside the pinned official Playwright image (see
 * the `e2e-playwright-testing` skill), never on a bare runner or laptop. They live in `visual/`,
 * outside the main config's `testDir`, so a regular `nx e2e` never picks them up.
 *
 * Every signed-in page is rendered against `visual/support/fake-backend.ts` rather than the real
 * stack, so only the Angular dev server is needed: no Keycloak, Rust API or Postgres.
 */
export default defineConfig({
  testDir: './visual',
  outputDir: '../../dist/.playwright/apps/fair-data-point-client/visual-test-results',
  // One flat, platform-less directory: the pinned image *is* the platform, and a readable
  // `<page>-<project>.png` name is what a reviewer scans in a PR diff.
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}-{projectName}{ext}',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  reporter: [
    ['list'],
    [
      'html',
      {
        open: 'never',
        outputFolder: '../../dist/.playwright/apps/fair-data-point-client/visual-report',
      },
    ],
  ],
  use: {
    baseURL,
    viewport: { width: 1280, height: 900 },
    // Dates render through Angular's date pipe, in the browser's own timezone and locale.
    timezoneId: 'UTC',
    locale: 'en-US',
  },
  expect: {
    toHaveScreenshot: { animations: 'disabled', caret: 'hide', scale: 'css' },
  },
  webServer: {
    command: 'pnpm exec nx run fair-data-point-client:serve',
    url: baseURL,
    reuseExistingServer: true,
    cwd: workspaceRoot,
    // A cold `nx serve` compile in a fresh container can outlast Playwright's 60s default.
    timeout: 180_000,
  },
  projects: [
    { name: 'light', use: { colorScheme: 'light' } },
    { name: 'dark', use: { colorScheme: 'dark' } },
  ],
});
