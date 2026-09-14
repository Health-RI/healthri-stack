import { test, expect } from '@playwright/test';
import { createReleasedSchema, createResource, fetchTestUserSubject } from './support/api-client';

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

  await page.goto(`/schemas/${schema.id}/resources`);
  await expect(page.getByRole('heading', { name: 'Resources' })).toBeVisible();

  const row = page.getByRole('link', { name: resourceId });
  await expect(row).toBeVisible();
  const ownerSubject = await fetchTestUserSubject(request);
  await expect(page.getByRole('cell', { name: ownerSubject })).toBeVisible();

  await row.click();
  await expect(page).toHaveURL(`/schemas/${schema.id}/resources/${resourceId}`);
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
  const matchingId = await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ` +
      `<urn:e2e:resource:matching:${suffix}> a ex:Thing ; dct:title "${matchingTitle}" .`,
  );
  const otherId = await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ` +
      `<urn:e2e:resource:other:${suffix}> a ex:Thing ; dct:title "${otherTitle}" .`,
  );

  await page.goto(`/schemas/${schema.id}/resources`);
  await expect(page.getByRole('link', { name: matchingId })).toBeVisible();
  await expect(page.getByRole('link', { name: otherId })).toBeVisible();

  await page.getByLabel('Search').fill('Findable');
  await page.getByRole('button', { name: 'Search' }).click();

  await expect(page.getByRole('link', { name: matchingId })).toBeVisible();
  await expect(page.getByRole('link', { name: otherId })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('link', { name: otherId })).toBeVisible();
});

test('shows an error banner for a resource id that does not exist', async ({ page }) => {
  await page.goto(
    '/schemas/00000000-0000-0000-0000-000000000000/resources/00000000-0000-0000-0000-000000000000',
  );
  await expect(page.getByRole('alert')).toHaveText('Unable to load this resource.');
});
