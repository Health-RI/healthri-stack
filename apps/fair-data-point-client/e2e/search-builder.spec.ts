import { test, expect, type Page } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';
import { chooseSchema } from './support/schema-picker';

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

const textBox = (page: Page) => page.getByRole('searchbox', { name: 'Search resources' });

test('narrows results by a picked value, shown as a chip that takes it away again', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Search Builder Schema ${suffix}`, SHACL);
  const matchingTitle = `Findable Widget ${suffix}`;
  const otherTitle = `Unrelated Gadget ${suffix}`;
  await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:matching:${suffix}`, matchingTitle),
  );
  await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:other:${suffix}`, otherTitle),
  );

  await page.goto('/resources');
  await chooseSchema(page, 'Schema(s)', schema.label);

  // Selecting the schema alone (no filter yet) already scopes the unfiltered list to it.
  await expect(page.getByRole('link', { name: matchingTitle })).toBeVisible();
  await expect(page.getByRole('link', { name: otherTitle })).toBeVisible();
  await expect(page).toHaveURL((url) => url.searchParams.getAll('schema').includes(schema.id));

  await page.getByRole('button', { name: 'Title', exact: true }).click();
  await page.getByRole('checkbox', { name: matchingTitle }).check();

  await expect(page.getByRole('status')).toHaveText('1 resource');
  await expect(page.getByRole('link', { name: matchingTitle })).toBeVisible();
  await expect(page.getByRole('link', { name: otherTitle })).toHaveCount(0);

  await page.getByRole('button', { name: `Remove ${matchingTitle}` }).click();
  await expect(page.getByRole('link', { name: otherTitle })).toBeVisible();
});

test('searches text, and keeps the search and the schema in a link that can be shared', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Search Builder Text ${suffix}`, SHACL);
  const matchingText = `Annual report ${suffix}`;
  const otherText = `Quarterly memo ${suffix}`;
  await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:text:${suffix}`, matchingText),
  );
  await createResource(
    request,
    schema.id,
    turtleFor(`urn:e2e:searchbuilder:other-text:${suffix}`, otherText),
  );

  await page.goto('/resources');
  await chooseSchema(page, 'Schema(s)', schema.label);
  await textBox(page).fill('annual report');
  await textBox(page).press('Enter');

  await expect(page.getByRole('link', { name: matchingText })).toBeVisible();
  await expect(page.getByRole('link', { name: otherText })).toHaveCount(0);

  // The same search, opened afresh from its URL.
  await page.goto(page.url());
  await expect(textBox(page)).toHaveValue('annual report');
  await expect(page.getByRole('link', { name: matchingText })).toBeVisible();
  await expect(page.getByRole('link', { name: otherText })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page.getByRole('link', { name: otherText })).toBeVisible();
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
  await createResource(
    request,
    schemaA.id,
    turtleFor(`urn:e2e:searchbuilder:a:${suffix}`, `Resource A ${suffix}`),
  );
  await createResource(
    request,
    schemaB.id,
    turtleFor(`urn:e2e:searchbuilder:b:${suffix}`, `Resource B ${suffix}`),
  );

  await page.goto('/resources');
  await chooseSchema(page, 'Schema(s)', schemaA.label);
  await chooseSchema(page, 'Schema(s)', schemaB.label);

  await expect(page.getByRole('link', { name: `Resource A ${suffix}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Resource B ${suffix}` })).toBeVisible();

  // The facets are the union of both schemas' shapes - only one "Title" facet, not two, since
  // both schemas declare the same property identically.
  await expect(page.getByRole('button', { name: 'Title', exact: true })).toHaveCount(1);
});

test("the SPARQL page can be filled from the catalogue's generated query", async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Search Builder Advanced Schema ${suffix}`,
    SHACL,
  );

  await page.goto('/resources');
  await chooseSchema(page, 'Schema(s)', schema.label);
  await textBox(page).fill(`report-${suffix}`);
  await textBox(page).press('Enter');

  await page.getByRole('link', { name: 'Advanced (SPARQL)' }).click();
  await page.getByRole('button', { name: 'Copy from catalogue' }).click();

  const textarea = page.getByRole('textbox');
  await expect(textarea).toHaveValue(/CONTAINS/);
  expect(await textarea.inputValue()).toContain(`report-${suffix}`);
});
