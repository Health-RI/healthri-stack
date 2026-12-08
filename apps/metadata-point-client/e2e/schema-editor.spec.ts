import { test, expect } from '@playwright/test';

test('creates a schema draft through the UI and navigates to its draft editor', async ({
  page,
}) => {
  const suffix = Date.now();
  const label = `E2E Created Schema ${suffix}`;

  await page.goto('/schemas');
  await page.getByRole('link', { name: 'New schema' }).click();
  await expect(page).toHaveURL('/schemas/create');

  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:CreatedThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] .
`);
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();

  // Milestone 6: creating a schema now lands on its draft editor, not an inline success message.
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);
  await expect(page.getByRole('heading', { name: 'Edit draft' })).toBeVisible();
  await expect(page.getByLabel('Label')).toHaveValue(label);
  // Not in the published list yet - creating only opens a draft, it doesn't release a version.
  await page.goto(`/schemas?q=${encodeURIComponent(label)}`);
  await expect(page.getByText('No schemas match your search.')).toBeVisible();
});

test('shows the server error inline for an invalid SHACL document, without navigating', async ({
  page,
}) => {
  await page.goto('/schemas/create');

  await page.getByLabel('Label').fill(`E2E Invalid Schema ${Date.now()}`);
  await page.getByLabel('SHACL document').fill('this is not valid turtle at all {{{');
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL('/schemas/create');
});

test('refuses valid Turtle that declares no shape with a target class', async ({ page }) => {
  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(`E2E Empty Schema ${Date.now()}`);
  await page.getByLabel('SHACL document').fill('<urn:e2e:x> <urn:e2e:p> "hello" .');
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();

  await expect(page.getByText('declares no shape with an sh:targetClass')).toBeVisible();
  await expect(page).toHaveURL(/\/schemas\/create$/);
});
