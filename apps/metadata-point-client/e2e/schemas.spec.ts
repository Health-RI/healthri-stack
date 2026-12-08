import { test, expect } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';

const shaclFor = (targetClass: string): string => `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:${targetClass} ;
    sh:property [
        sh:path dct:title ;
        sh:name "Title" ;
        sh:datatype xsd:string ;
        sh:minCount 1 ;
    ] .
`;

test('lists a schema and shows its SHACL shape on the detail page', async ({ page, request }) => {
  const label = `E2E Schema ${Date.now()}`;
  const schema = await createReleasedSchema(request, label, shaclFor('Thing'));

  await page.goto(`/schemas?q=${encodeURIComponent(label)}`);
  // exact: true - other E2E-created schemas' timestamp-based labels could otherwise share a
  // substring with this one, which would violate Playwright's strict-mode single-match rule.
  const row = page.getByRole('link', { name: label, exact: true });
  await expect(row).toBeVisible();

  await row.click();
  await expect(page).toHaveURL(`/schemas/${schema.id}`);
  await expect(page.getByRole('heading', { name: label })).toBeVisible();
  await expect(page.getByText('Thing', { exact: true })).toBeVisible();
  // The raw SHACL is on its own tab, not the first thing on the page.
  await expect(page.locator('pre')).toHaveCount(0);
  await page.getByRole('tab', { name: 'SHACL' }).click();
  await expect(page.locator('pre')).toContainText('sh:NodeShape');
});

test('links from a schema to its (empty) resources list', async ({ page, request }) => {
  const label = `E2E Schema No Resources ${Date.now()}`;
  const schema = await createReleasedSchema(request, label, shaclFor('Empty'));

  await page.goto(`/schemas/${schema.id}`);
  await page.getByRole('link', { name: 'View 0 resources' }).click();

  await expect(page).toHaveURL(`/resources?schema=${schema.id}`);
  await expect(page.getByText('No resources match these filters.')).toBeVisible();
});

test('finds schemas by their label, on the server, and keeps the search in the link', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const findableLabel = `E2E Findable Filter Schema ${suffix}`;
  const otherLabel = `E2E Unrelated Filter Schema ${suffix}`;
  await createReleasedSchema(request, findableLabel, shaclFor('FindableThing'));
  await createReleasedSchema(request, otherLabel, shaclFor('OtherThing'));

  await page.goto(`/schemas?q=${encodeURIComponent(`Filter Schema ${suffix}`)}`);
  await expect(page.getByRole('link', { name: findableLabel, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: otherLabel, exact: true })).toBeVisible();

  await page.getByLabel('Search schemas').fill(`Findable Filter Schema ${suffix}`);
  await page.getByRole('button', { name: 'Search' }).click();

  await expect(page).toHaveURL((url) => url.searchParams.get('q')?.includes('Findable') === true);
  await expect(page.getByRole('link', { name: findableLabel, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: otherLabel, exact: true })).toHaveCount(0);

  await page.getByLabel('Search schemas').fill(`no schema is called this ${suffix}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('No schemas match your search.')).toBeVisible();
});

test('says so, with a way back, for a schema id that does not exist', async ({ page }) => {
  await page.goto('/schemas/00000000-0000-0000-0000-000000000000');
  await expect(page.getByRole('heading', { name: 'Schema not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the schemas' }).click();
  await expect(page).toHaveURL(/\/schemas$/);
});
