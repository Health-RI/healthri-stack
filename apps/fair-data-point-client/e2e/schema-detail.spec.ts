import { expect, test } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <urn:e2e:> .

ex:BigShape a sh:NodeShape ;
    sh:targetClass ex:BigThing ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype xsd:string ; sh:minCount 1 ; sh:maxCount 1 ; sh:order 0 ] ;
    sh:property [ sh:path ex:code ; sh:name "Code" ; sh:order 1 ] .

ex:SmallShape a sh:NodeShape ;
    sh:targetClass ex:SmallThing ;
    sh:property [ sh:path ex:note ; sh:name "Note" ] .
`;

test("lists the schema's classes, unfolds their fields and creates a resource of one", async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Schema Classes ${suffix}`, SHACL);

  await page.goto(`/schemas/${schema.id}`);

  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `E2E Schema Classes ${suffix}`,
  );
  const rows = page.locator('.schema-detail__classes > tbody > tr');
  await expect(rows).toHaveCount(2);
  // Richest class first, with its field and required counts.
  await expect(rows.first()).toContainText('BigThing');
  await expect(rows.first().locator('td').nth(1)).toHaveText('2');
  await expect(rows.first().locator('td').nth(2)).toHaveText('1');

  await rows.first().getByRole('button', { name: 'Fields' }).click();
  const fields = page.locator('.schema-detail__fields tbody tr');
  await expect(fields).toHaveCount(2);
  await expect(fields.first()).toContainText('Title');
  await expect(fields.first()).toContainText('required');
  await expect(fields.first()).toContainText('1..1');

  // "Create" on a class opens the form for it, with no question about what to describe.
  await rows.last().getByRole('link', { name: 'Create' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('type') === 'urn:e2e:SmallThing');
  await expect(page.getByLabel('Note')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What do you want to describe?' })).toHaveCount(0);
});

test('offers to create a resource from the page header, asking what to describe', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Schema Header ${suffix}`, SHACL);

  await page.goto(`/schemas/${schema.id}`);
  await page.getByRole('link', { name: 'Create resource' }).click();

  await expect(page).toHaveURL(`/schemas/${schema.id}/resources/create`);
  await expect(page.getByRole('heading', { name: 'What do you want to describe?' })).toBeVisible();
});

test('has a breadcrumb back to all schemas', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Schema Crumb ${suffix}`, SHACL);

  await page.goto(`/schemas/${schema.id}`);
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Schemas' })
    .click();

  await expect(page).toHaveURL('/schemas');
});
