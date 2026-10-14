import { test, expect, type Page } from '@playwright/test';
import { parentCatalog, registerSource } from './support/federation-api';
import {
  arrangeFederation,
  tearDownFederation,
  type Dataset,
  type Registered,
} from './support/topology';

/**
 * The search page, against the federation in playwright.config.mts (see support/topology.ts): a
 * dataset on each of two FAIR Data Points, one of them reached directly and through a nested
 * catalog, the other only through the nested catalog.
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

/** Fills in "Title contains <text>" and searches, as a user would. */
async function searchTitleContaining(page: Page, text: string): Promise<void> {
  await page.getByLabel('Field', { exact: true }).selectOption({ label: 'Title' });
  await page.getByLabel('Operator', { exact: true }).selectOption({ label: 'contains' });
  await page.getByLabel('Value', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}

test('finds resources across an FDP and a nested catalog, showing where each was found', async ({
  page,
}) => {
  await page.goto('/search');
  await searchTitleContaining(page, `Federation ${run}`);

  await expect(page.getByRole('heading', { name: 'Results (2)' })).toBeVisible();
  const alpha = page.getByRole('row').filter({ hasText: alphaDataset.iri });
  const beta = page.getByRole('row').filter({ hasText: betaDataset.iri });
  // Each result shows the value searched on, named by the schema, and the FDP that has it.
  await expect(alpha).toContainText(`Title: ${alphaDataset.title}`);
  await expect(alpha).toContainText('E2E alpha');
  await expect(beta).toContainText('E2E beta');
});

test('narrows the results to the FDPs ticked', async ({ page }) => {
  await page.goto('/search');
  await searchTitleContaining(page, `Federation ${run}`);
  await expect(page.getByRole('heading', { name: 'Results (2)' })).toBeVisible();

  await page.getByRole('group', { name: 'Show results found at' }).getByLabel('E2E beta').uncheck();

  await expect(page.getByRole('heading', { name: 'Results (1)' })).toBeVisible();
  await expect(page.getByText(alphaDataset.iri)).toBeVisible();
  await expect(page.getByText(betaDataset.iri)).toBeHidden();
});

test('shows how every source fared, including the FDPs behind a nested catalog', async ({
  page,
}) => {
  await page.goto('/search');
  await searchTitleContaining(page, `Federation ${run}`);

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
    kind: 'fdp',
  });
  registered.push({ catalog: parentCatalog, source: unreachable });

  await page.goto('/search');
  await searchTitleContaining(page, `Federation ${run} alpha`);

  await expect(page.getByRole('alert')).toContainText('Some sources did not answer');
  await expect(page.getByRole('row').filter({ hasText: alphaDataset.iri })).toBeVisible();
  await expect(page.locator('fc-source-status-list').first()).toContainText('Failed');
});

test('says so when nothing matches', async ({ page }) => {
  await page.goto('/search');
  await searchTitleContaining(page, `no such title ${run}`);

  await expect(page.getByText('No resources match this search.')).toBeVisible();
});

test('clears the results along with the filters', async ({ page }) => {
  await page.goto('/search');
  await searchTitleContaining(page, `Federation ${run}`);
  await expect(page.getByRole('heading', { name: 'Results (2)' })).toBeVisible();

  await page.getByRole('button', { name: 'Clear' }).click();

  await expect(page.getByRole('heading', { name: /Results/ })).toBeHidden();
});
