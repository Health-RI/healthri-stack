import { test, expect } from '@playwright/test';
import {
  callApi,
  createReleasedSchema,
  createResource,
  releaseNextVersion,
  updateResource,
} from './support/api-client';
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

test('keeps a non-conforming submission as a draft, unlinked from the schema', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Override Schema ${suffix}`, SHACL);

  await page.goto(`/schemas/${schema.id}/resources/create`);
  // Leave the required Title field blank - a real conformance failure.
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page.getByText('attention before this resource matches the schema')).toBeVisible();

  await page.getByRole('button', { name: 'Save as a draft anyway' }).click();

  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]+$/);
  await expect(
    page.getByText('Saved as a draft. Only you can see it until you publish it.'),
  ).toBeVisible();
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

// Version 2.0.0 of the pinned-edit schema: the title as before, plus a description it now requires.
const SHACL_WITH_REQUIRED_DESCRIPTION = SHACL.replace(
  '    ] .',
  `    ] ;
    sh:property [
        sh:path dct:description ;
        sh:name "Description" ;
        sh:datatype xsd:string ;
        sh:minCount 1 ;
    ] .`,
);

/** A record on 1.0.0 of a fresh schema whose 2.0.0 then requires a description it lacks. */
async function recordBehindItsSchema(
  request: Parameters<typeof createResource>[0],
  suffix: number,
): Promise<{ id: string; subject: string }> {
  const schema = await createReleasedSchema(request, `E2E Pinned Edit Schema ${suffix}`, SHACL);
  const subject = `urn:e2e:pinned:${suffix}`;
  const id = await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> .
<${subject}> a ex:Thing ; dct:title "E2E Pinned Record ${suffix}" .`,
  );
  await releaseNextVersion(request, schema.id, '2.0.0', SHACL_WITH_REQUIRED_DESCRIPTION);
  return { id, subject };
}

/** The versions the record is linked to, from the API. */
async function linkedVersions(
  request: Parameters<typeof createResource>[0],
  id: string,
): Promise<string[]> {
  const response = await callApi(request, `/resources/${id}`);
  const body = JSON.parse(response.text) as { schema_links: { version: string }[] };
  return body.schema_links.map((link) => link.version);
}

// An edit is checked against the version the record is linked to, not the latest: a requirement
// added in a later version must neither block the edit, nor silently unlink the record, nor move
// it to the newer version. Moving up is the explicit "Upgrade" on the Schemas tab.
test('saving an edit keeps a record on its schema version when a newer version requires more', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const { id, subject } = await recordBehindItsSchema(request, suffix);

  // Through the API: the edit is accepted without `force`, and the record stays on 1.0.0.
  await updateResource(
    request,
    id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> .
<${subject}> a ex:Thing ; dct:title "E2E Pinned Record ${suffix} (API edit)" .`,
  );
  expect(await linkedVersions(request, id)).toEqual(['1.0.0']);

  // Through the form: it is built from 1.0.0, so it asks for no description, and saving keeps 1.0.0.
  await page.goto(`/resources/${id}/edit`);
  await expect(page.getByText('Checked against')).toContainText('v1.0.0');
  await expect(page.getByLabel('Title').first()).toBeVisible();
  await expect(page.getByLabel('Description')).toHaveCount(0);
  await page.getByLabel('Title').first().fill(`E2E Pinned Record ${suffix} (form edit)`);
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByText('Everything checks out')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByText('Your changes are saved.')).toBeVisible();
  expect(await linkedVersions(request, id)).toEqual(['1.0.0']);
  await openSchemasTab(page);
  await expect(page.getByText('Version 2.0.0 of')).toBeVisible();
});

test('saving an edit anyway names the schema link it removes before removing it', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const { id } = await recordBehindItsSchema(request, suffix);

  await page.goto(`/resources/${id}/edit`);
  // Break the record's own version: 1.0.0 requires a title.
  await page.getByLabel('Title').first().fill('');
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByRole('alert')).toContainText(
    `removes this record’s link to E2E Pinned Edit Schema ${suffix} v1.0.0, because it no longer matches`,
  );
  await page.getByRole('button', { name: 'Save anyway' }).click();

  await expect(page).toHaveURL((url) => url.pathname === `/resources/${id}`);
  await expect(page.getByText('Not linked to a schema')).toBeVisible();
  expect(await linkedVersions(request, id)).toEqual([]);
});
