import { test, expect } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';
import { openOptionalFields, openSchemasTab } from './support/resource-page';
import { chooseSchema } from './support/schema-picker';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:FeedbackThing ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ; sh:order 0 ] ;
    sh:property [ sh:path ex:count ; sh:name "Count" ; sh:datatype xsd:integer ; sh:order 1 ] .
`;

test('says what is wrong in plain words, in form order, and moves focus to the summary', async ({
  page,
  request,
}) => {
  const schema = await createReleasedSchema(request, `E2E Feedback Schema ${Date.now()}`, SHACL);

  await page.goto(`/schemas/${schema.id}/resources/create`);
  await openOptionalFields(page);
  await page.getByLabel('Count').fill('many');
  await page.getByRole('button', { name: 'Check' }).click();

  const summary = page.getByText('attention before this resource matches the schema');
  await expect(summary).toBeVisible();
  const issues = page.getByRole('complementary', { name: 'Validation issues' });
  await expect(issues).toContainText('Title is required: add a value.');
  await expect(issues).toContainText('Count must be a whole number.');
  await expect(issues).not.toContainText('MinCount');
  // In the order the form lists its fields, not the validator's.
  const items = await issues.getByRole('listitem').allInnerTexts();
  expect(items[0]).toContain('Title');
  expect(items[1]).toContain('Count');

  await expect(page.getByLabel('Title')).toHaveAttribute('aria-required', 'true');
  await expect(page.getByLabel('Title')).toHaveAttribute('aria-invalid', 'true');
  // Focus is on the summary, so a keyboard or screen-reader user is told about the result.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
    .toContain('resource-editor__summary');
});

test('confirms a save on the record page once, and Cancel leaves without saving', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Saved Schema ${suffix}`, SHACL);

  await page.goto(`/schemas/${schema.id}/resources/create`);
  await page.getByLabel('Title').fill(`Saved ${suffix}`);
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page.getByText('The resource is created.')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: `Saved ${suffix}` })).toBeVisible();
  await expect(page.getByText('The resource is created.')).toHaveCount(0);

  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Title').fill(`Changed ${suffix}`);
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: `Saved ${suffix}` })).toBeVisible();

  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Title').fill(`Changed ${suffix}`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Your changes are saved.')).toBeVisible();
  await expect(page.getByRole('heading', { name: `Changed ${suffix}` })).toBeVisible();
});

test('explains why a schema could not be linked, in plain words', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Link Reason Schema ${suffix}`, SHACL);

  // A record with no schema and no title, which the schema requires.
  await page.goto('/resources/create');
  await page.getByLabel('Raw Turtle').fill(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
<urn:e2e:untitled:${suffix}> a ex:FeedbackThing ; dct:description "No title ${suffix}" .
`);
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]+$/);

  await openSchemasTab(page);
  await chooseSchema(page, 'Add schema', schema.label);
  await page.getByRole('button', { name: 'Link', exact: true }).click();

  await expect(page.getByText('does not match that schema yet')).toBeVisible();
  await expect(page.getByText('Title is required: add a value.')).toBeVisible();
});
