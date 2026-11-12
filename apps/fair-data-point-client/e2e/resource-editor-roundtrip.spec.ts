import { test, expect } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';
import { openRdfTab } from './support/resource-page';

// A small helper class is listed *before* the main one, and the main one has more fields: the
// editor must default to (and, for an existing resource, detect) the main class.
const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:LicenceShape a sh:NodeShape ;
    sh:targetClass ex:Licence ;
    sh:property [ sh:path ex:licenceNote ; sh:name "Licence note" ] .

ex:ThingShape a sh:NodeShape ;
    sh:targetClass ex:Thing ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ;
    sh:property [ sh:path dct:description ; sh:name "Description" ] ;
    sh:property [ sh:path ex:code ; sh:name "Code" ] .
`;

test('editing a resource keeps the triples the form does not own', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Roundtrip ${suffix}`, SHACL);
  const resourceId = await createResource(
    request,
    schema.id,
    `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<urn:e2e:thing:${suffix}> a ex:Thing ;
    dct:title "Original title ${suffix}"@en ;
    ex:licence <urn:e2e:licence:${suffix}> ;
    ex:contact [ ex:name "Data Office ${suffix}" ] .

<urn:e2e:licence:${suffix}> a ex:Licence ; ex:licenceNote "CC-BY ${suffix}" .
`,
  );

  await page.goto(`/resources/${resourceId}/edit`);

  // The form is for the resource's own class (Thing), not the licence node it mentions.
  await expect(page.getByLabel('Title').first()).toHaveValue(`Original title ${suffix}`);
  await expect(page.getByText('Licence note')).toHaveCount(0);

  await page.getByLabel('Title').first().fill(`Renamed ${suffix}`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(`/resources/${resourceId}`);

  await openRdfTab(page);
  const document = page.locator('pre');
  await expect(document).toContainText(`Renamed ${suffix}`);
  await expect(document).not.toContainText(`Original title ${suffix}`);
  // Everything the form has no field for survives the save.
  await expect(document).toContainText(`CC-BY ${suffix}`);
  await expect(document).toContainText(`Data Office ${suffix}`);
  await expect(document).toContainText(`urn:e2e:licence:${suffix}`);
});

test('creating from the top-level page offers a schema, defaulting to its main class', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Create Picker ${suffix}`, SHACL);

  await page.goto('/resources/create');
  await expect(page.getByRole('heading', { name: 'Submit new resource' })).toBeVisible();
  // No schema chosen yet: only raw Turtle is on offer.
  await expect(page.getByRole('textbox', { name: 'Raw Turtle' })).toBeVisible();

  await page.getByLabel('Schema').selectOption({ label: `${schema.label} v1.0.0` });

  // Thing has three fields to Licence's one, so it's the default rather than the first-listed.
  await expect(page.getByLabel('Resource type')).toHaveValue('urn:e2e:Thing');
  await expect(page.getByLabel('Title').first()).toBeVisible();
});
