import { test, expect } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';

// A subject unique to this test file's runs - see search.spec.ts's identical reasoning: the
// triple store's default graph is the union of every named graph, so queries/assertions need
// to be certain which triples are theirs.
const shaclFor = (subject: string): string => `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<${subject}> a sh:NodeShape ;
    sh:targetClass ex:EditorThing ;
    sh:property [
        sh:path dct:title ;
        sh:name "Title" ;
        sh:minCount 1 ;
    ] .
`;

test('submits a new resource through the UI and shows it on the resource page', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Editor Schema ${suffix}`,
    shaclFor(`urn:e2e:editor-schema:${suffix}`),
  );
  const title = `E2E Editor Resource ${suffix}`;

  await page.goto(`/schemas/${schema.id}/resources/create`);
  await page.getByRole('textbox').fill(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
<urn:e2e:editor-resource:${suffix}> a ex:EditorThing ; dct:title "${title}" .
`);
  await page.getByRole('button', { name: 'Submit' }).click();

  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));
  await expect(page.locator('pre')).toContainText(title);
  // Created through the browser's own authenticated session, so testuser is genuinely the
  // owner - not the API-helper's separate token, unlike schemas.spec.ts/resources.spec.ts.
  await expect(page.getByRole('link', { name: 'Edit' })).toBeVisible();
});

test('shows a validation report inline for non-conforming Turtle, without navigating', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Editor Schema ${suffix}`,
    shaclFor(`urn:e2e:editor-schema:${suffix}`),
  );

  await page.goto(`/schemas/${schema.id}/resources/create`);
  // Missing the schema's required dct:title.
  await page.getByRole('textbox').fill(`
@prefix ex: <urn:e2e:> .
<urn:e2e:invalid-resource:${suffix}> a ex:EditorThing .
`);
  await page.getByRole('button', { name: 'Submit' }).click();

  await expect(page.getByText('This resource does not conform to the schema:')).toBeVisible();
  await expect(page).toHaveURL(`/schemas/${schema.id}/resources/create`);
});

test('edits an existing resource as its owner', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Editor Schema ${suffix}`,
    shaclFor(`urn:e2e:editor-schema:${suffix}`),
  );
  const originalTitle = `E2E Editable ${suffix}`;

  await page.goto(`/schemas/${schema.id}/resources/create`);
  await page.getByRole('textbox').fill(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
<urn:e2e:editable-resource:${suffix}> a ex:EditorThing ; dct:title "${originalTitle}" .
`);
  await page.getByRole('button', { name: 'Submit' }).click();
  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));

  await page.getByRole('link', { name: 'Edit' }).click();
  // eslint-disable-next-line security/detect-non-literal-regexp -- originalTitle is a string this test itself just built from Date.now(), never external/attacker input.
  await expect(page.getByRole('textbox')).toHaveValue(new RegExp(originalTitle));

  const updatedTitle = `E2E Edited ${suffix}`;
  await page.getByRole('textbox').fill(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
<urn:e2e:editable-resource:${suffix}> a ex:EditorThing ; dct:title "${updatedTitle}" .
`);
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.locator('pre')).toContainText(updatedTitle);
});
