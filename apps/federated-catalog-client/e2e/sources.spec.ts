import { test, expect, type Locator, type Page } from '@playwright/test';
import { adminAuthFile } from './support/auth-files';
import {
  betaMetadataPoint,
  listSources,
  parentCatalog,
  removeSource,
} from './support/federation-api';

// Managing sources is for admins; the shared `user.json` session is a plain user.
test.use({ storageState: adminAuthFile });
test.describe.configure({ mode: 'serial' });

const LABEL_PREFIX = 'E2E UI';
// Nothing listens on port 2; port 1 is the federation spec's own unreachable source.
const UNREACHABLE_URL = 'http://localhost:2';

// The sources these specs create live in the parent catalog's database, shared with the
// federation spec, so every one is removed afterwards.
test.afterEach(async ({ request }) => {
  for (const source of await listSources(request, parentCatalog)) {
    if (source.label.startsWith(LABEL_PREFIX)) {
      await removeSource(request, parentCatalog, source);
    }
  }
});

async function addSource(page: Page, label: string, baseUrl: string): Promise<void> {
  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('Base URL').fill(baseUrl);
  await page.getByRole('button', { name: 'Save' }).click();
}

const rowOf = (page: Page, label: string): Locator => page.getByRole('row', { name: label });

test('adds a source, which then shows as not yet checked', async ({ page }) => {
  await page.goto('/sources');
  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByLabel('Label').fill(`${LABEL_PREFIX} add`);
  await page.getByLabel('Base URL').fill(betaMetadataPoint.baseUrl);
  // Follows the base URL until it is edited by hand.
  await expect(page.getByLabel('Endpoint URL')).toHaveValue(
    `${betaMetadataPoint.baseUrl}/api/search/sparql`,
  );
  await page.getByLabel('Kind').selectOption({ label: 'Metadata Point' });
  await page.getByRole('button', { name: 'Save' }).click();

  const row = rowOf(page, `${LABEL_PREFIX} add`);
  await expect(row).toContainText('Metadata Point');
  await expect(row).toContainText(betaMetadataPoint.baseUrl);
  await expect(row).toContainText('Not checked');
});

test('checks a source that answers, and one that does not', async ({ page }) => {
  await page.goto('/sources');
  await addSource(page, `${LABEL_PREFIX} up`, betaMetadataPoint.baseUrl);
  await expect(rowOf(page, `${LABEL_PREFIX} up`)).toBeVisible();
  await addSource(page, `${LABEL_PREFIX} down`, UNREACHABLE_URL);
  await expect(rowOf(page, `${LABEL_PREFIX} down`)).toBeVisible();

  await rowOf(page, `${LABEL_PREFIX} up`).getByRole('button', { name: 'Check' }).click();
  await expect(rowOf(page, `${LABEL_PREFIX} up`)).toContainText('Healthy');

  await page.getByRole('button', { name: 'Check all' }).click();
  await expect(rowOf(page, `${LABEL_PREFIX} up`)).toContainText('Healthy');
  await expect(rowOf(page, `${LABEL_PREFIX} down`)).toContainText('Unreachable');
});

test('edits a source, including its kind', async ({ page }) => {
  await page.goto('/sources');
  await addSource(page, `${LABEL_PREFIX} edit`, betaMetadataPoint.baseUrl);
  await rowOf(page, `${LABEL_PREFIX} edit`).getByRole('button', { name: 'Edit' }).click();

  await page.getByLabel('Label').fill(`${LABEL_PREFIX} edited`);
  await page.getByLabel('Kind').selectOption({ label: 'Federated catalog' });
  await page.getByRole('button', { name: 'Save' }).click();

  const row = rowOf(page, `${LABEL_PREFIX} edited`);
  await expect(row).toContainText('Federated catalog');
  await expect(rowOf(page, `${LABEL_PREFIX} edit$`)).toBeHidden();
});

test('refuses the same base URL twice, with the server message', async ({ page }) => {
  await page.goto('/sources');
  await addSource(page, `${LABEL_PREFIX} first`, betaMetadataPoint.baseUrl);
  await expect(rowOf(page, `${LABEL_PREFIX} first`)).toBeVisible();

  await addSource(page, `${LABEL_PREFIX} second`, betaMetadataPoint.baseUrl);

  await expect(page.getByRole('alert')).toContainText('already registered');
});

test('deletes a source only after confirming', async ({ page }) => {
  await page.goto('/sources');
  await addSource(page, `${LABEL_PREFIX} delete`, betaMetadataPoint.baseUrl);
  const row = rowOf(page, `${LABEL_PREFIX} delete`);

  await row.getByRole('button', { name: 'Delete' }).click();
  await row.getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toBeVisible();

  await row.getByRole('button', { name: 'Delete' }).click();
  await row.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(row).toBeHidden();
});

test('offers the Sources link to an admin', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('link', { name: 'Sources' })).toBeVisible();
});
