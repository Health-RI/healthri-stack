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

// Exercises the widget-derivation fallback chain end-to-end: sh:in -> select, xsd:boolean ->
// tri-state select, xsd:date -> a date input - none of these properties carry a dash:editor
// hint, so this proves `deriveWidget`'s plain-SHACL-constraint fallback against a real server
// round-trip, not just @health-ri/shacl-form's own unit tests.
const richShaclFor = (subject: string): string => `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<${subject}> a sh:NodeShape ;
    sh:targetClass ex:RichThing ;
    sh:property [
        sh:path dct:title ;
        sh:name "Title" ;
        sh:minCount 1 ;
    ] ;
    sh:property [
        sh:path ex:status ;
        sh:name "Status" ;
        sh:in ("draft" "published") ;
    ] ;
    sh:property [
        sh:path ex:active ;
        sh:name "Active" ;
        sh:datatype xsd:boolean ;
    ] ;
    sh:property [
        sh:path ex:publishedOn ;
        sh:name "Published on" ;
        sh:datatype xsd:date ;
    ] .
`;

test('submits a new resource through the generated form and shows it on the resource page', async ({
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
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Submit' }).click();

  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));
  await expect(page.locator('pre')).toContainText(title);
  // Created through the browser's own authenticated session, so testuser is genuinely the
  // owner - not the API-helper's separate token, unlike schemas.spec.ts/resources.spec.ts.
  await expect(page.getByRole('link', { name: 'Edit' })).toBeVisible();
});

test('shows a validation report inline for a missing required field, without navigating', async ({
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
  // Leave the required Title field blank.
  await page.getByRole('button', { name: 'Submit' }).click();

  await expect(page.getByText('This resource does not conform to the schema.')).toBeVisible();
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
  await page.getByLabel('Title').fill(originalTitle);
  await page.getByRole('button', { name: 'Submit' }).click();
  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));

  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByLabel('Title')).toHaveValue(originalTitle);

  const updatedTitle = `E2E Edited ${suffix}`;
  await page.getByLabel('Title').fill(updatedTitle);
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.locator('pre')).toContainText(updatedTitle);
});

test('renders and round-trips the sh:in/boolean/date widget fallback chain', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Rich Schema ${suffix}`,
    richShaclFor(`urn:e2e:rich-schema:${suffix}`),
  );
  const title = `E2E Rich Resource ${suffix}`;

  await page.goto(`/schemas/${schema.id}/resources/create`);
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Status').selectOption('published');
  await page.getByLabel('Active').selectOption('true');
  await page.getByLabel('Published on').fill('2026-01-15');
  await page.getByRole('button', { name: 'Submit' }).click();

  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));
  const body = page.locator('pre');
  await expect(body).toContainText(title);
  await expect(body).toContainText('published');
  await expect(body).toContainText('true');
  await expect(body).toContainText('2026-01-15');

  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByLabel('Status')).toHaveValue('published');
  await expect(page.getByLabel('Active')).toHaveValue('true');
  await expect(page.getByLabel('Published on')).toHaveValue('2026-01-15');
});

test('labels the offending field inline and jumps to it from the error sidebar', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Rich Schema ${suffix}`,
    richShaclFor(`urn:e2e:rich-schema:${suffix}`),
  );

  await page.goto(`/schemas/${schema.id}/resources/create`);
  // Leave Title (the only required field) blank, but fill the others - only Title should be
  // flagged, both inline and in the sidebar, and only Title should be focused on click.
  await page.getByLabel('Status').selectOption('published');
  await page.getByLabel('Active').selectOption('true');
  await page.getByLabel('Published on').fill('2026-01-15');
  await page.getByRole('button', { name: 'Check' }).click();

  const sidebar = page.locator('.resource-editor__error-sidebar');
  await expect(sidebar).toBeVisible();
  const titleField = page.locator('.property-field', { hasText: 'Title' });
  await expect(titleField).toHaveClass(/property-field--invalid/);

  await sidebar.getByRole('button', { name: 'Title' }).click();

  await expect(page.getByLabel('Title')).toBeFocused();
  await expect(page.getByLabel('Status')).not.toBeFocused();
  await expect(page.getByLabel('Active')).not.toBeFocused();
});

test('includes fields inherited from an extended base schema, not just its own', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  // A minimal stand-in for tools/seed-data/fixtures/schemas/base-entity.ttl: an abstract shape
  // targeting the same class as the schema that extends it, with its own required property.
  const baseShacl = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<urn:e2e:base-schema:${suffix}> a sh:NodeShape ;
    sh:targetClass ex:ComposedThing ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] .
`;
  const extendingShacl = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<urn:e2e:extending-schema:${suffix}> a sh:NodeShape ;
    sh:targetClass ex:ComposedThing ;
    sh:property [ sh:path dct:description ; sh:name "Description" ] .
`;
  const baseSchema = await createReleasedSchema(request, `E2E Base Schema ${suffix}`, baseShacl);
  const schema = await createReleasedSchema(
    request,
    `E2E Extending Schema ${suffix}`,
    extendingShacl,
    [baseSchema.id],
  );
  const title = `E2E Composed Resource ${suffix}`;

  await page.goto(`/schemas/${schema.id}/resources/create`);
  // Title only exists on the base schema this one extends - if the generated form fetched only
  // this schema's own SHACL (not the merged, effective one a submission is actually validated
  // against), this field wouldn't be here at all and the required-title failure below would
  // never have a chance to be fixed through the form.
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('Proves composition reaches the generated form.');
  await page.getByRole('button', { name: 'Submit' }).click();

  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));
  await expect(page.locator('pre')).toContainText(title);
});

test('blocks a non-URL value in a uri field client-side, via native browser validation', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const homepageShacl = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

<urn:e2e:uri-schema:${suffix}> a sh:NodeShape ;
    sh:targetClass ex:UriThing ;
    sh:property [ sh:path ex:homepage ; sh:name "Homepage" ; sh:nodeKind sh:IRI ] .
`;
  const schema = await createReleasedSchema(
    request,
    `E2E URI Schema ${suffix}`,
    homepageShacl,
  );

  await page.goto(`/schemas/${schema.id}/resources/create`);
  await page.getByLabel('Homepage').fill('not-a-url');
  await page.getByRole('button', { name: 'Submit' }).click();

  // The browser's own native constraint validation blocks this before any request is even
  // made - still on the create page, and no server-side ValidationReport ever rendered.
  await expect(page).toHaveURL(`/schemas/${schema.id}/resources/create`);
  await expect(page.getByText('This resource does not conform to the schema:')).toHaveCount(0);

  await page.getByLabel('Homepage').fill('https://example.org/');
  await page.getByRole('button', { name: 'Submit' }).click();

  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));
  await expect(page.locator('pre')).toContainText('https://example.org/');
});

test('checks validity without navigating or persisting anything', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Editor Schema ${suffix}`,
    shaclFor(`urn:e2e:editor-schema:${suffix}`),
  );

  await page.goto(`/schemas/${schema.id}/resources/create`);
  // Leave the required Title field blank - "Check" should report the same violation "Submit"
  // would, but without navigating or creating a resource.
  await page.getByRole('button', { name: 'Check' }).click();

  await expect(page.getByText('This resource does not conform to the schema.')).toBeVisible();
  await expect(page).toHaveURL(`/schemas/${schema.id}/resources/create`);

  await page.getByLabel('Title').fill(`E2E Checked Resource ${suffix}`);
  await page.getByRole('button', { name: 'Check' }).click();

  await expect(page.getByText('This resource conforms to the schema.')).toBeVisible();
  // Still on the create page - "Check" never submits, unlike "Submit".
  await expect(page).toHaveURL(`/schemas/${schema.id}/resources/create`);
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
});

test('falls back to raw Turtle for whatever the generated form cannot yet express', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Editor Schema ${suffix}`,
    shaclFor(`urn:e2e:editor-schema:${suffix}`),
  );
  const title = `E2E Raw Turtle Resource ${suffix}`;

  await page.goto(`/schemas/${schema.id}/resources/create`);
  await page.getByRole('button', { name: 'Edit raw Turtle instead' }).click();
  await page.getByLabel('Raw Turtle').fill(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
<urn:e2e:raw-resource:${suffix}> a ex:EditorThing ; dct:title "${title}" .
`);
  await page.getByRole('button', { name: 'Submit' }).click();

  // eslint-disable-next-line security/detect-non-literal-regexp -- schema.id is a UUID this test itself just created via the API helper, never external/attacker input.
  await expect(page).toHaveURL(new RegExp(`/schemas/${schema.id}/resources/[0-9a-f-]+$`));
  await expect(page.locator('pre')).toContainText(title);
});
