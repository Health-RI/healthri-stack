import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** Loads every image on the page, including the lazy ones below the fold, and returns the URLs of
 * those that failed. Scrolls to the bottom first because a lazy image only loads once it is near
 * the viewport, and polls rather than waiting for network silence. */
export async function brokenImages(page: Page): Promise<string[]> {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect
    .poll(() => page.evaluate(() => [...document.images].every((image) => image.complete)))
    .toBe(true);
  return page.evaluate(() =>
    [...document.images].filter((image) => image.naturalWidth === 0).map((image) => image.src),
  );
}
