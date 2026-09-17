import { test, expect } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';

const TITLE_PATH = 'http://purl.org/dc/terms/title';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <urn:e2e:> .

ex:SearchBuilderShape a sh:NodeShape ;
    sh:targetClass ex:SearchBuilderThing ;
    sh:property [
        sh:path dct:title ;
        sh:name "Title" ;
        sh:datatype xsd:string ;
        sh:minCount 1 ;
    ] .
`;

function turtleFor(subject: string, title: string): string {
  return (
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ` +
    `<${subject}> a ex:SearchBuilderThing ; dct:title "${title}" .`
  );
}

test('narrows results with a single-schema filter row', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Search Builder Schema ${suffix}`, SHACL);
  const matchingTitle = `Findable Widget ${suffix}`;
  const otherTitle = `Unrelated Gadget ${suffix}`;
  const matchingId = await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:matching:${suffix}`, matchingTitle),
  );
  const otherId = await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:other:${suffix}`, otherTitle),
  );

  await page.goto('/search');
  await page.getByLabel('Schema(s)').selectOption([schema.id]);

  // Selecting the schema alone (no filter yet) already scopes the unfiltered list to it.
  await expect(page.getByRole('link', { name: matchingId })).toBeVisible();
  await expect(page.getByRole('link', { name: otherId })).toBeVisible();

  await page.getByLabel('Field').selectOption(TITLE_PATH);
  await page.getByLabel('Operator').selectOption('contains');
  await page.getByLabel('Value').fill('Findable');
  await page.getByRole('button', { name: 'Search' }).click();

  await expect(page.getByRole('link', { name: matchingId })).toBeVisible();
  await expect(page.getByRole('link', { name: otherId })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('link', { name: otherId })).toBeVisible();
});

test('selecting multiple schemas shows resources conforming to either one', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schemaA = await createReleasedSchema(request, `E2E Search Builder Schema A ${suffix}`, SHACL);
  const schemaB = await createReleasedSchema(request, `E2E Search Builder Schema B ${suffix}`, SHACL);
  const resourceAId = await createResource(
    request,
    schemaA.id,
    turtleFor(`urn:e2e:searchbuilder:a:${suffix}`, `Resource A ${suffix}`),
  );
  const resourceBId = await createResource(
    request,
    schemaB.id,
    turtleFor(`urn:e2e:searchbuilder:b:${suffix}`, `Resource B ${suffix}`),
  );

  await page.goto('/search');
  await page.getByLabel('Schema(s)').selectOption([schemaA.id, schemaB.id]);

  await expect(page.getByRole('link', { name: resourceAId })).toBeVisible();
  await expect(page.getByRole('link', { name: resourceBId })).toBeVisible();

  // The field list is the union of both schemas' shapes - only one "Title" entry, not two,
  // since both schemas declare the same property identically.
  await expect(page.getByLabel('Field').getByRole('option', { name: 'Title' })).toHaveCount(1);
});

test('the Advanced tab can be filled from the builder\'s generated query', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Search Builder Advanced Schema ${suffix}`,
    SHACL,
  );

  await page.goto('/search');
  await page.getByLabel('Schema(s)').selectOption([schema.id]);
  await page.getByLabel('Field').selectOption(TITLE_PATH);
  await page.getByLabel('Operator').selectOption('contains');
  await page.getByLabel('Value').fill(`report-${suffix}`);

  await page.getByRole('button', { name: 'Advanced' }).click();
  await page.getByRole('button', { name: 'Copy from builder' }).click();

  const textarea = page.getByRole('textbox');
  await expect(textarea).toHaveValue(/CONTAINS/);
  expect(await textarea.inputValue()).toContain(`report-${suffix}`);
});
