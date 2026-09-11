import { test, expect } from '@playwright/test';

test('creates a schema draft through the UI and shows a success message', async ({ page }) => {
  const suffix = Date.now();
  const label = `E2E Created Schema ${suffix}`;

  await page.goto('/schemas');
  await page.getByRole('link', { name: 'Create schema' }).click();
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
  await page.getByRole('button', { name: 'Create' }).click();

  await expect(page.getByRole('status')).toContainText('Schema draft created');
  // Still on the create route - there's no draft view yet to navigate to (milestone 6).
  await expect(page).toHaveURL('/schemas/create');
  // Not in the published list yet - creating only opens a draft, it doesn't release a version.
  await page.goto('/schemas');
  await expect(page.getByRole('link', { name: label, exact: true })).toHaveCount(0);
});

test('shows the server error inline for an invalid SHACL document, without navigating', async ({
  page,
}) => {
  await page.goto('/schemas/create');

  await page.getByLabel('Label').fill(`E2E Invalid Schema ${Date.now()}`);
  await page.getByLabel('SHACL document').fill('this is not valid turtle at all {{{');
  await page.getByRole('button', { name: 'Create' }).click();

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL('/schemas/create');
});
