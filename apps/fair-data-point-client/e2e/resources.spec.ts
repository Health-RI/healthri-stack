import { test, expect } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';
import { openRdfTab } from './support/resource-page';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <urn:e2e:> .

ex:ResourceShape a sh:NodeShape ;
    sh:targetClass ex:Thing ;
    sh:property [
        sh:path dct:title ;
        sh:name "Title" ;
        sh:datatype xsd:string ;
        sh:minCount 1 ;
    ] .
`;

test('lists a submitted resource and shows its RDF document', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Resource Schema ${suffix}`, SHACL);
  const title = `E2E Resource ${suffix}`;
  const turtle = `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<urn:e2e:resource:${suffix}> a ex:Thing ; dct:title "${title}" .
`;
  const resourceId = await createResource(request, schema.id, turtle);

  // A schema's resources are the catalogue narrowed to that schema.
  await page.goto(`/schemas/${schema.id}/resources`);
  await expect(page).toHaveURL(`/resources?schema=${schema.id}`);
  await expect(page.getByRole('heading', { name: 'Catalogue' })).toBeVisible();

  const card = page.getByRole('link', { name: title });
  await expect(card).toBeVisible();
  await expect(page.getByText('You ·')).toBeVisible();

  await card.click();
  await expect(page).toHaveURL(`/resources/${resourceId}`);
  await openRdfTab(page);
  await expect(page.locator('pre')).toContainText(title);
});

test('searches resources by an RDF property value, narrowing the list', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Search Schema ${suffix}`, SHACL);
  const matchingTitle = `Findable Widget ${suffix}`;
  const otherTitle = `Unrelated Gadget ${suffix}`;
  await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ` +
      `<urn:e2e:resource:matching:${suffix}> a ex:Thing ; dct:title "${matchingTitle}" .`,
  );
  await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ` +
      `<urn:e2e:resource:other:${suffix}> a ex:Thing ; dct:title "${otherTitle}" .`,
  );

  await page.goto(`/resources?schema=${schema.id}`);
  await expect(page.getByRole('link', { name: matchingTitle })).toBeVisible();
  await expect(page.getByRole('link', { name: otherTitle })).toBeVisible();

  await page.getByRole('searchbox', { name: 'Search resources' }).fill('Findable');
  await page.getByRole('button', { name: 'Search', exact: true }).click();

  await expect(page.getByRole('link', { name: matchingTitle })).toBeVisible();
  await expect(page.getByRole('link', { name: otherTitle })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page.getByRole('link', { name: otherTitle })).toBeVisible();
});

test('says so, with a way back, for a resource id that does not exist', async ({ page }) => {
  await page.goto(
    '/schemas/00000000-0000-0000-0000-000000000000/resources/00000000-0000-0000-0000-000000000000',
  );
  await expect(page.getByRole('heading', { name: 'Resource not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the catalogue' }).click();
  await expect(page).toHaveURL(/\/resources$/);
});
