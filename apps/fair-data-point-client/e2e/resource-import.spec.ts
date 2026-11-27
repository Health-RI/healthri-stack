import { test, expect } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';

// A file can describe many records. The importer finds them through the classes the schemas
// target, shows each with whether it meets its schema, and saves only the ones that were chosen.
test('imports the records of one file separately, as drafts, and can undo it', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const recordClass = `urn:e2e:import:Thing${suffix}`;
  const schema = await createReleasedSchema(
    request,
    `E2E Import Schema ${suffix}`,
    `@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .

<urn:e2e:import:shape:${suffix}> a sh:NodeShape ;
    sh:targetClass <${recordClass}> ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] .
`,
  );
  const goodTitle = `E2E Import Good ${suffix}`;
  const turtle = `@prefix dct: <http://purl.org/dc/terms/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .

<urn:e2e:import:good:${suffix}> a <${recordClass}> ;
    dct:title "${goodTitle}" ;
    dct:publisher <urn:e2e:import:publisher:${suffix}> .
<urn:e2e:import:publisher:${suffix}> a foaf:Agent ; foaf:name "E2E Publisher" .
<urn:e2e:import:bad:${suffix}> a <${recordClass}> ; dct:description "Has no title" .
`;

  // One place to make a resource, with the import as its second tab.
  await page.goto('/resources');
  await page.getByRole('link', { name: 'New resource' }).click();
  await expect(page).toHaveURL(/\/resources\/create$/);
  await page.getByRole('tab', { name: 'Import a file' }).click();
  await expect(page).toHaveURL(/\/resources\/create\?mode=import$/);
  await expect(page.getByRole('heading', { name: 'Choose a Turtle file' })).toBeVisible();

  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'two.ttl', mimeType: 'text/turtle', buffer: Buffer.from(turtle) });

  // The review: two records, the publisher is a part of the first and not a record of its own.
  await expect(page.getByRole('heading', { name: 'two.ttl holds 2 records' })).toBeVisible();
  await expect(page.getByText(goodTitle)).toBeVisible();
  await expect(page.getByText('Ready', { exact: true })).toBeVisible();
  await expect(page.getByText(`Does not meet E2E Import Schema ${suffix}`)).toBeVisible();
  await expect(page.getByText('1 of 2 records will be imported (1 as draft)')).toBeVisible();

  await page.getByRole('button', { name: 'Import 1 record' }).click();

  await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible();
  await expect(page.getByText('Saved as a draft')).toBeVisible();
  await page.getByRole('link', { name: goodTitle }).click();
  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: goodTitle })).toBeVisible();
  expect(schema.id).toBeTruthy();

  // Undo it: the draft nobody edited is removed.
  await page.goBack();
  await page.getByRole('button', { name: 'Discard these 1 draft' }).click();
  await expect(page.getByText('Removed 1 draft.')).toBeVisible();
});

test('the old import address opens the import tab of the new resource page', async ({ page }) => {
  await page.goto('/resources/import');

  await expect(page).toHaveURL(/\/resources\/create\?mode=import$/);
  await expect(page.getByRole('tab', { name: 'Import a file' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'New resource' })).toBeVisible();
});

test('the form notices several records in the Turtle and offers to import them', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const recordClass = `urn:e2e:import:Several${suffix}`;
  await createReleasedSchema(
    request,
    `E2E Several Schema ${suffix}`,
    `@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .

<urn:e2e:import:several:${suffix}> a sh:NodeShape ;
    sh:targetClass <${recordClass}> ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] .
`,
  );

  await page.goto('/resources/create');
  await page.getByLabel('Raw Turtle').fill(`@prefix dct: <http://purl.org/dc/terms/> .
<urn:e2e:several:a:${suffix}> a <${recordClass}> ; dct:title "First ${suffix}" .
<urn:e2e:several:b:${suffix}> a <${recordClass}> ; dct:title "Second ${suffix}" .
`);

  await expect(page.getByText('This holds 2 records')).toBeVisible();
  await page.getByRole('button', { name: 'Review them as an import' }).click();

  await expect(page).toHaveURL(/\/resources\/create\?mode=import$/);
  await expect(page.getByRole('heading', { name: /holds 2 records/ })).toBeVisible();
  await expect(page.getByText(`First ${suffix}`)).toBeVisible();
  await expect(page.getByText(`Second ${suffix}`)).toBeVisible();
});

test("says what is wrong with a file that is not Turtle, in the parser's words", async ({
  page,
}) => {
  await page.goto('/resources/create?mode=import');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'broken.ttl', mimeType: 'text/turtle', buffer: Buffer.from('<a> <b>') });

  await expect(page.getByRole('alert')).toContainText('This file is not valid Turtle');
  await expect(page.getByRole('heading', { name: 'Choose a Turtle file' })).toBeVisible();
});
