import { test, expect, type Page } from '@playwright/test';
import { parentCatalog, registerSource, THEME_PATH } from './support/federation-api';
import {
  arrangeFederation,
  tearDownFederation,
  type Dataset,
  type Registered,
} from './support/topology';

/**
 * The search page, against the federation in playwright.config.mts (see support/topology.ts): a
 * dataset on each of two Metadata Points, one of them reached directly and through a nested
 * catalog, the other only through the nested catalog. The page is a facet panel beside the
 * results; the search lives in the URL.
 */
test.describe.configure({ mode: 'serial' });

const run = Date.now();
let registered: Registered[] = [];
let alphaDataset: Dataset;
let betaDataset: Dataset;

test.beforeAll(async ({ request }) => {
  ({ alphaDataset, betaDataset, registered } = await arrangeFederation(request, run));
});

test.afterAll(async ({ request }) => {
  await tearDownFederation(request, registered);
});

const textBox = (page: Page) => page.getByRole('searchbox', { name: 'Search', exact: true });
const count = (page: Page) => page.getByRole('status');

/** Searches for `text` with the panel's text box, as a user would. */
async function searchText(page: Page, text: string): Promise<void> {
  await textBox(page).fill(text);
  await textBox(page).press('Enter');
}

test('lists resources on arrival, and finds them by text across a Metadata Point and a nested catalog', async ({
  page,
}) => {
  await page.goto('/search');
  await expect(count(page)).toContainText('resources');

  await searchText(page, `Federation ${run}`);

  await expect(count(page)).toHaveText('2 resources');
  await expect(page).toHaveURL(/[?&]q=Federation/);
  const alpha = page.getByRole('row').filter({ hasText: alphaDataset.iri });
  const beta = page.getByRole('row').filter({ hasText: betaDataset.iri });
  // Each result shows the Metadata Point that has it.
  await expect(alpha).toContainText('E2E alpha');
  await expect(beta).toContainText('E2E beta');
});

test('narrows by a picked value, shown as a chip that takes it away again', async ({ page }) => {
  await page.goto('/search');
  await searchText(page, `Federation ${run}`);
  await expect(count(page)).toHaveText('2 resources');

  await page.getByRole('button', { name: 'Theme', exact: true }).click();
  // Other runs' themes are offered too; narrow the list to this run's.
  await page.getByRole('searchbox', { name: 'Find a value in Theme' }).fill(String(run));
  await page.getByRole('checkbox', { name: alphaDataset.theme }).check();

  await expect(count(page)).toHaveText('1 resource');
  await expect(page.getByRole('row').filter({ hasText: alphaDataset.iri })).toBeVisible();
  // The row shows the value it was found by, named by the schema.
  await expect(page.getByRole('row').filter({ hasText: alphaDataset.iri })).toContainText(
    `Theme: ${alphaDataset.theme}`,
  );

  await page.getByRole('button', { name: `Remove ${alphaDataset.theme}` }).click();

  await expect(count(page)).toHaveText('2 resources');
});

test('filters by a date range and a number range', async ({ page }) => {
  await page.goto('/search');
  await searchText(page, `Federation ${run}`);

  await page.getByLabel('Release date, from').fill('2024-01-01');
  await page.getByLabel('Release date, from').press('Tab');
  await expect(count(page)).toHaveText('1 resource');
  await expect(page.getByText(alphaDataset.iri)).toBeVisible();

  await page.getByRole('button', { name: 'Clear Release date' }).click();
  await expect(count(page)).toHaveText('2 resources');

  await page.getByLabel('Number of records, from').fill('1000');
  await page.getByLabel('Number of records, from').press('Tab');
  await expect(count(page)).toHaveText('1 resource');
  await expect(page.getByText(betaDataset.iri)).toBeVisible();
});

test('opens a shared link with its search in place, and clears it', async ({ page }) => {
  const params = new URLSearchParams([
    ['q', `Federation ${run}`],
    ['v', `${THEME_PATH}|${betaDataset.theme}`],
  ]);
  await page.goto(`/search?${params.toString()}`);

  await expect(count(page)).toHaveText('1 resource');
  await expect(textBox(page)).toHaveValue(`Federation ${run}`);
  await expect(page.getByRole('button', { name: `Remove ${betaDataset.theme}` })).toBeVisible();

  await page.getByRole('button', { name: 'Clear all filters' }).click();

  await expect(page).toHaveURL(/\/search$/);
  await expect(textBox(page)).toHaveValue('');
  await expect(page.getByRole('button', { name: `Remove ${betaDataset.theme}` })).toBeHidden();
});

test('narrows the results to the Metadata Points ticked', async ({ page }) => {
  await page.goto('/search');
  await searchText(page, `Federation ${run}`);
  await expect(count(page)).toHaveText('2 resources');

  await page.getByRole('group', { name: 'Show results found at' }).getByLabel('E2E beta').uncheck();

  await expect(count(page)).toHaveText('1 resource');
  await expect(page.getByText(alphaDataset.iri)).toBeVisible();
  await expect(page.getByText(betaDataset.iri)).toBeHidden();
});

test('shows how every source fared, including the Metadata Points behind a nested catalog', async ({
  page,
}) => {
  await page.goto('/search');
  await searchText(page, `Federation ${run}`);

  const sources = page.locator('fc-source-status-list').first();
  await expect(sources).toContainText('E2E nested');
  // Behind the nested catalog, listed under it.
  await expect(sources.locator('fc-source-status-list')).toContainText('E2E beta');
  await expect(sources.locator('fc-source-status-list')).toContainText('Answered');
});

test('warns that results may be incomplete when a source does not answer', async ({
  page,
  request,
}) => {
  // Nothing listens on port 1.
  const unreachable = await registerSource(request, parentCatalog, 'E2E unreachable', {
    baseUrl: 'http://localhost:1',
    kind: 'metadata_point',
  });
  registered.push({ catalog: parentCatalog, source: unreachable });

  await page.goto('/search');
  await searchText(page, `Federation ${run} alpha`);

  await expect(page.getByRole('alert')).toContainText('Some sources did not answer');
  await expect(page.getByRole('row').filter({ hasText: alphaDataset.iri })).toBeVisible();
  await expect(page.locator('fc-source-status-list').first()).toContainText('Failed');
});

test('says so when nothing matches', async ({ page }) => {
  await page.goto('/search');
  await searchText(page, `no such title ${run}`);

  await expect(page.getByText('No resources match this search.')).toBeVisible();
});
