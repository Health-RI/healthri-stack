import { test, expect } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';
import { openRdfTab, openSchemasTab } from './support/resource-page';
import { chooseSchema } from './support/schema-picker';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <urn:e2e:> .

ex:LinkShape a sh:NodeShape ;
    sh:targetClass ex:Thing ;
    sh:property [
        sh:path dct:title ;
        sh:name "Title" ;
        sh:datatype xsd:string ;
        sh:minCount 1 ;
    ] .
`;

// Exercises the many-to-many resource/schema relationship end-to-end: a resource created with no
// schema at all, overriding a non-conforming submission, and adding/removing a schema link after
// the fact - see resources.rs's module doc for why a link is only ever created once it's true.
test('submits a resource with no schema via the top-level create route', async ({ page }) => {
  const suffix = Date.now();
  const title = `E2E Schemaless Resource ${suffix}`;

  await page.goto('/resources/create');
  // No schema means no shape to generate a form from - the raw-Turtle textarea is the only
  // input shown, with no "Edit raw Turtle instead" toggle needed to reach it.
  await page.getByLabel('Raw Turtle').fill(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
<urn:e2e:schemaless:${suffix}> a ex:Thing ; dct:title "${title}" .
`);
  await page.getByRole('button', { name: 'Create resource' }).click();

  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]+$/);
  await openRdfTab(page);
  await expect(page.locator('pre')).toContainText(title);
  await expect(page.getByText('Not linked to a schema')).toBeVisible();
});

test('overrides a non-conforming submission and saves it anyway, unlinked from the schema', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Override Schema ${suffix}`, SHACL);

  await page.goto(`/schemas/${schema.id}/resources/create`);
  // Leave the required Title field blank - a real conformance failure.
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page.getByText('attention before this resource matches the schema')).toBeVisible();

  await page.getByRole('button', { name: 'Save anyway' }).click();

  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]+$/);
  await expect(page.getByText('Not linked to a schema')).toBeVisible();
});

test('links and unlinks an existing resource to a schema from its detail page', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Manage Links Schema ${suffix}`, SHACL);
  const title = `E2E Linkable Resource ${suffix}`;

  await page.goto('/resources/create');
  // No schema means no shape to generate a form from - the raw-Turtle textarea is the only
  // input shown, with no "Edit raw Turtle instead" toggle needed to reach it.
  await page.getByLabel('Raw Turtle').fill(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
<urn:e2e:linkable:${suffix}> a ex:Thing ; dct:title "${title}" .
`);
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]+$/);

  await openSchemasTab(page);
  await chooseSchema(page, 'Add schema', schema.label);
  await page.getByRole('button', { name: 'Link', exact: true }).click();

  await expect(page.getByRole('link', { name: `E2E Manage Links Schema ${suffix}` })).toBeVisible();
  await expect(page.getByText(`Conforms to E2E Manage Links Schema ${suffix}`)).toBeVisible();

  await page.getByRole('button', { name: 'Unlink' }).click();
  await expect(page.getByText('Not linked to a schema')).toBeVisible();
});
