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

test('creating from the top-level page asks for a schema, then what to describe, richest type first', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Create Picker ${suffix}`, SHACL);

  await page.goto('/resources/create');
  await expect(page.getByRole('heading', { name: 'New resource' })).toBeVisible();
  // No schema chosen yet: only raw Turtle is on offer.
  await expect(page.getByRole('textbox', { name: 'Raw Turtle' })).toBeVisible();

  await page
    .getByLabel('Schema', { exact: true })
    .selectOption({ label: `${schema.label} v1.0.0` });

  // Thing has three fields to Licence's one, so it comes first rather than first-listed.
  const cards = page.getByRole('button', { name: /\d+ fields?/ });
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Thing');
  await expect(cards.first()).toContainText('3 fields · 1 required');
  await expect(cards.last()).toContainText('Licence');

  await cards.first().click();
  await expect(page.getByLabel('Title').first()).toBeVisible();
  await expect(page.getByText('1 required field empty')).toBeVisible();

  await page.getByRole('button', { name: 'Change type' }).click();
  await expect(cards).toHaveCount(2);
});

test('a ?type= link skips choosing and opens the form for that class', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Create Type Link ${suffix}`, SHACL);

  await page.goto(
    `/schemas/${schema.id}/resources/create?type=${encodeURIComponent('urn:e2e:Licence')}`,
  );

  await expect(page.getByLabel('Licence note')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What do you want to describe?' })).toHaveCount(0);
});

test('keeps the optional fields folded away until they are needed', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Create Groups ${suffix}`, SHACL);

  await page.goto(
    `/schemas/${schema.id}/resources/create?type=${encodeURIComponent('urn:e2e:Thing')}`,
  );

  await expect(page.getByRole('heading', { name: 'Required (1)' })).toBeVisible();
  const optional = page.locator('details.resource-editor__optional');
  await expect(optional).toContainText('Optional fields (2)');
  await expect(optional).not.toHaveAttribute('open', '');
  await expect(page.getByLabel('Description')).toBeHidden();

  await optional.locator('summary').click();
  await expect(page.getByLabel('Description')).toBeVisible();
});

const SHACL_WITH_REQUIRED_NESTED = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:ThingShape a sh:NodeShape ;
    sh:targetClass ex:Thing ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ;
    sh:property [ sh:path ex:contact ; sh:name "Contact" ; sh:minCount 1 ; sh:maxCount 1 ] .
`;

test('a required field holding a nested record shows as filled and survives a save', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Nested Required ${suffix}`,
    SHACL_WITH_REQUIRED_NESTED,
  );
  const resourceId = await createResource(
    request,
    schema.id,
    `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

<urn:e2e:nested:${suffix}> a ex:Thing ;
    dct:title "Nested ${suffix}" ;
    ex:contact [ rdfs:label "Data Office ${suffix}" ] .
`,
  );

  await page.goto(`/resources/${resourceId}/edit`);

  await expect(page.getByText(`Data Office ${suffix}`)).toBeVisible();
  await expect(page.getByText('All required fields are filled in')).toBeVisible();

  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(`/resources/${resourceId}`);
  await openRdfTab(page);
  await expect(page.locator('pre')).toContainText(`Data Office ${suffix}`);
});
