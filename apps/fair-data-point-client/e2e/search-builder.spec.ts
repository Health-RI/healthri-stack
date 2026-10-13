import { test, expect, type Page } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';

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

const textBox = (page: Page) => page.getByRole('searchbox', { name: 'Search', exact: true });

test('narrows results by a picked value, shown as a chip that takes it away again', async ({
  page,
  request,
}) => {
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
  await expect(page).toHaveURL((url) => url.searchParams.getAll('schema').includes(schema.id));

  await page.getByRole('button', { name: 'Title', exact: true }).click();
  await page.getByRole('checkbox', { name: matchingTitle }).check();

  await expect(page.getByRole('status')).toHaveText('1 resource');
  await expect(page.getByRole('link', { name: matchingId })).toBeVisible();
  await expect(page.getByRole('link', { name: otherId })).toHaveCount(0);

  await page.getByRole('button', { name: `Remove ${matchingTitle}` }).click();
  await expect(page.getByRole('link', { name: otherId })).toBeVisible();
});

test('searches text, and keeps the search and the schema in a link that can be shared', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Search Builder Text ${suffix}`, SHACL);
  const matchingId = await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:text:${suffix}`, `Annual report ${suffix}`),
  );
  const otherId = await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:other-text:${suffix}`, `Quarterly memo ${suffix}`),
  );

  await page.goto('/search');
  await page.getByLabel('Schema(s)').selectOption([schema.id]);
  await textBox(page).fill('annual report');
  await textBox(page).press('Enter');

  await expect(page.getByRole('link', { name: matchingId })).toBeVisible();
  await expect(page.getByRole('link', { name: otherId })).toHaveCount(0);

  // The same search, opened afresh from its URL.
  await page.goto(page.url());
  await expect(textBox(page)).toHaveValue('annual report');
  await expect(page.getByRole('link', { name: matchingId })).toBeVisible();
  await expect(page.getByRole('link', { name: otherId })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page.getByRole('link', { name: otherId })).toBeVisible();
});

test('selecting multiple schemas shows resources conforming to either one', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schemaA = await createReleasedSchema(
    request,
    `E2E Search Builder Schema A ${suffix}`,
    SHACL,
  );
  const schemaB = await createReleasedSchema(
    request,
    `E2E Search Builder Schema B ${suffix}`,
    SHACL,
  );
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

  // The facets are the union of both schemas' shapes - only one "Title" facet, not two, since
  // both schemas declare the same property identically.
  await expect(page.getByRole('button', { name: 'Title', exact: true })).toHaveCount(1);
});

test("the Advanced tab can be filled from the builder's generated query", async ({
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
  await textBox(page).fill(`report-${suffix}`);
  await textBox(page).press('Enter');

  await page.getByRole('button', { name: 'Advanced' }).click();
  await page.getByRole('button', { name: 'Copy from builder' }).click();

  const textarea = page.getByRole('textbox');
  await expect(textarea).toHaveValue(/CONTAINS/);
  expect(await textarea.inputValue()).toContain(`report-${suffix}`);
});
