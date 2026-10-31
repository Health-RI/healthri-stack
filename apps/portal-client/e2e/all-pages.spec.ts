import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { brokenImages } from './support/images';

// Every page the server has, read from the content files themselves, so a page added by a re-crawl
// is covered without touching this file. Catches what no hand-picked spec would: a block that fails
// to render, a missing asset, markup the sanitizer drops, a table that widens a phone screen.
const PAGES_DIR = join(__dirname, '../../portal-server/content/pages');
const PHONE = { width: 390, height: 800 };
/** Keycloak's session check is outside what this spec is about. */
const KEYCLOAK_ORIGIN = 'http://localhost:8080';

interface ContentPage {
  readonly path: string;
  readonly title: string;
}

/** The content directory is this repo's own committed files, never user input. */
function readPages(): ContentPage[] {
  return readdirSync(PAGES_DIR).flatMap((lang) =>
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- directory names come from the listing above.
    readdirSync(join(PAGES_DIR, lang)).map(
      (file) =>
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- file names come from the listing above.
        JSON.parse(readFileSync(join(PAGES_DIR, lang, file), 'utf8')) as ContentPage,
    ),
  );
}

const pages = readPages();

test.describe('every page of the portal', () => {
  for (const content of pages) {
    test(`${content.path} renders cleanly`, async ({ page }) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(`error: ${error.message}`));
      page.on('console', (message) => {
        const text = message.text();
        // Resource failures are reported by the response listener below, with their URL.
        if (
          ['error', 'warning'].includes(message.type()) &&
          !text.includes('Failed to load resource')
        ) {
          problems.push(`${message.type()}: ${text}`);
        }
      });
      page.on('response', (response) => {
        if (response.status() >= 400 && !response.url().startsWith(KEYCLOAK_ORIGIN)) {
          problems.push(`${response.status()} ${response.url()}`);
        }
      });

      await page.goto(content.path);
      // The title of the page is the one heading its layout gives the document.
      await expect(page.locator('main h1').first()).toHaveText(content.title.replace(/\s+/g, ' '));
      expect(await brokenImages(page), 'images that failed to load').toEqual([]);
      const sideways = () =>
        page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(await sideways(), 'horizontal overflow on a desktop screen').toBeLessThanOrEqual(0);

      await page.setViewportSize(PHONE);
      expect(await sideways(), 'horizontal overflow on a phone').toBeLessThanOrEqual(0);

      expect(problems).toEqual([]);
    });
  }
});
