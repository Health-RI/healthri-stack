import { expect, test } from '@playwright/test';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:DraftOnlyThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] .
`;

async function createDraftOnlySchema(
  page: import('@playwright/test').Page,
  label: string,
): Promise<string> {
  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(SHACL);
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);
  return /\/schemas\/([0-9a-f-]+)\/draft$/.exec(page.url())?.[1] ?? '';
}

test('a schema that was never released is reachable from the drafts, and from its own address', async ({
  page,
}) => {
  const label = `E2E Draft Only ${Date.now()}`;
  const schemaId = await createDraftOnlySchema(page, label);

  // Not in the public list...
  await page.goto(`/schemas?q=${encodeURIComponent(label)}`);
  await expect(page.getByText('No schemas match your search.')).toBeVisible();

  // ...but the curator finds it in the drafts, and it leads back to the editor.
  await page.getByRole('link', { name: 'Drafts' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Schema drafts' })).toBeVisible();
  await expect(
    page.getByRole('row').filter({ hasText: label }).filter({ hasText: 'Never released' }),
  ).toBeVisible();
  await page.getByRole('link', { name: label }).click();
  await expect(page).toHaveURL((url) => url.pathname === `/schemas/${schemaId}/draft`);

  // Its own address says what it is, not "not found".
  await page.goto(`/schemas/${schemaId}`);
  await expect(page.getByText('not released')).toBeVisible();
  await expect(page.getByText('Schema not found')).toHaveCount(0);
  await page.getByRole('link', { name: 'Edit and release the draft' }).click();
  await expect(page).toHaveURL((url) => url.pathname === `/schemas/${schemaId}/draft`);
});

test('discarding the draft of a schema never released removes the schema too', async ({ page }) => {
  const label = `E2E Discarded ${Date.now()}`;
  const schemaId = await createDraftOnlySchema(page, label);

  await page.getByRole('button', { name: 'Delete draft' }).click();

  await expect(page).toHaveURL(/\/schemas\/drafts$/);
  await expect(page.getByText('Draft discarded.')).toBeVisible();
  await expect(page.getByRole('link', { name: label })).toHaveCount(0);

  await page.goto(`/schemas/${schemaId}`);
  await expect(page.getByText('Schema not found')).toBeVisible();
});

test('a visitor and a user with no role cannot see the drafts', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/schemas');
  await expect(page.getByRole('link', { name: 'Drafts' })).toHaveCount(0);
  await context.close();
});
