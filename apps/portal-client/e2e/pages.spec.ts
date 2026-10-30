import { test, expect } from '@playwright/test';

// The content under test is the committed crawl of healthdata.nl (apps/portal-server/content),
// so these specs name real pages: a change to the content that removes one is meant to fail here.

test('front page: hero, entry cards and counters', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveTitle(/Home \| Nationaal Gezondheidsdataportaal/);
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeAttached();
  await expect(page.getByRole('link', { name: 'Naar services' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Datagebruiker' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Health Data Services' })).toBeVisible();
  // The footer and header come from the site content, not from the page.
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Sitemap' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Hoofdnavigatie' })).toBeVisible();
});

test('following an in-portal link navigates without a full reload', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    (window as unknown as { marker: string }).marker = 'same-document';
  });

  await page.getByRole('link', { name: 'Naar services' }).click();

  await expect(page).toHaveURL('/services');
  expect(await page.evaluate(() => (window as unknown as { marker?: string }).marker)).toBe(
    'same-document',
  );
});

test('a service page shows its provider and properties', async ({ page }) => {
  await page.goto('/services/fair-essentials');

  await expect(page.getByRole('heading', { level: 1, name: 'FAIR Essentials' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Kruimelpad' }).getByText('Services'),
  ).toBeVisible();
  await expect(page.getByAltText('Logo Maastricht UMC')).toBeVisible();
  await expect(page.getByText('Training & begeleiding')).toBeVisible();
  // The "on this page" menu links to the headings of the text blocks.
  await page.getByRole('link', { name: 'Aan de slag' }).first().click();
  await expect(page).toHaveURL(/#aan-de-slag$/);
});

test('a FAQ page expands and collapses its answers', async ({ page }) => {
  await page.goto('/nationale-gezondheidsdatacatalogus-faqs');

  const question = page.getByText('Waar kan de datagebruiker datasets zoeken en vinden?');
  const answer = page.locator('details', { has: question }).locator('.expander__body');
  await expect(answer).toBeHidden();
  await question.click();
  await expect(answer).toBeVisible();
  await question.click();
  await expect(answer).toBeHidden();
});

test('switches language to the same page in English and back', async ({ page }) => {
  await page.goto('/services/fair-essentials');
  await expect(page.locator('html')).toHaveAttribute('lang', 'nl');

  await page.getByRole('button', { name: /Nederlands/ }).click();
  await page.getByRole('link', { name: 'English' }).click();

  await expect(page).toHaveURL(/\/en\/services\//);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1, name: 'FAIR Essentials' })).toBeVisible();
  await expect(
    page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' }),
  ).toBeVisible();

  await page.getByRole('button', { name: /English/ }).click();
  await page.getByRole('link', { name: 'Nederlands' }).click();
  await expect(page).toHaveURL('/services/fair-essentials');
});

test('an English deep link loads English content straight away', async ({ page }) => {
  await page.goto('/en');

  await expect(page).toHaveTitle(/Home \| National Health Data Portal/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('a path with no page shows the CMS’s not-found page', async ({ page }) => {
  await page.goto('/this/is/not/a/page');

  await expect(page.getByRole('heading', { level: 1, name: /404/ })).toBeVisible();
  await expect(
    page.getByText('De pagina waar u naar op zoek was bestaat niet (meer).'),
  ).toBeVisible();
});

test('a video is not requested from its host until asked for', async ({ page }) => {
  const thirdParty: string[] = [];
  page.on('request', (request) => {
    if (/vimeo|youtube/.test(request.url())) {
      thirdParty.push(request.url());
    }
  });
  await page.goto('/datagebruiker');

  const play = page.getByRole('button', { name: /Gegevens Verbeteren Levens/ });
  await expect(play).toBeVisible();
  expect(thirdParty).toEqual([]);

  await play.click();
  await expect(page.locator('iframe[src*="player.vimeo.com"]')).toBeVisible();
});
