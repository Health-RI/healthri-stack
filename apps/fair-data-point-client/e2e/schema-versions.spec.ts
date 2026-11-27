import { test, expect } from '@playwright/test';
import { createReleasedSchema, createResource, releaseNextVersion } from './support/api-client';

test('shows a compatibility preview and releases the open draft as a new version', async ({
  page,
}) => {
  const suffix = Date.now();
  const label = `E2E Versioned Schema ${suffix}`;

  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:VersionedThing .
`);
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  // Releasing is done from the draft itself, which is where creating the schema lands.
  await expect(page.getByRole('heading', { name: 'Release this draft' })).toBeVisible();
  // The compatibility check is surfaced before a release is possible - a brand new draft has no
  // resources pinned to any prior version yet, so it trivially reports 0 of 0.
  await expect(
    page.getByText(
      'on any version of this schema would conform to it if this draft were released now.',
    ),
  ).toBeVisible();

  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
  // Nothing is released until it is confirmed.
  await expect(page.getByText('Release version 1.0.0?')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm release' }).click();

  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/versions$/);
  await expect(page.getByText('Version 1.0.0 is released.')).toBeVisible();
  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();
  await expect(page.getByText('No draft is currently open for this schema.')).toBeVisible();

  // Now shows up via schema-list/schema-detail, since it's a released version.
  await page.goto(`/schemas?q=${encodeURIComponent(label)}`);
  await expect(page.getByRole('link', { name: label, exact: true })).toBeVisible();
});

test('shows a structural diff against the current latest version before releasing', async ({
  page,
}) => {
  const suffix = Date.now();
  const label = `E2E Diffed Schema ${suffix}`;

  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:DiffedThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] .
`);
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
  await page.getByRole('button', { name: 'Confirm release' }).click();
  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();

  await page.getByRole('link', { name: 'Start one' }).click();
  await expect(page.getByRole('heading', { name: 'Start a draft' })).toBeVisible();
  // Starting a fresh draft has no prior draft to prefill the label from, unlike editing one.
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:DiffedThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] ;
    sh:property [ sh:path dct:description ; sh:minCount 1 ] .
`);
  await page.getByRole('button', { name: 'Start draft' }).click();
  // Opening a fresh draft navigates to schema-detail, not back to the (now edit-mode) editor.
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+$/);
  await expect(page.getByText('Draft opened.')).toBeVisible();

  await page.getByRole('link', { name: 'Edit draft' }).click();
  await expect(page.getByText('Changes since the current latest version')).toBeVisible();
  // The added dct:description property shape - a fresh blank node, so its own added triples
  // (sh:path and sh:minCount) both show up; nothing from the untouched dct:title shape does.
  await expect(page.getByText('purl.org/dc/terms/description')).toBeVisible();
  await expect(page.getByText('No changes.')).toHaveCount(0);
});

test('inspects a released version from the versions list', async ({ page }) => {
  const suffix = Date.now();
  const label = `E2E Inspected Schema ${suffix}`;

  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:InspectedThing ;
    sh:property [ sh:path dct:title ; sh:name "Title" ] .
`);
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
  await page.getByRole('button', { name: 'Confirm release' }).click();
  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();

  await page.getByRole('link', { name: '1.0.0' }).click();

  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/versions\/1\.0\.0$/);
  await expect(page.getByRole('heading', { name: '1.0.0' })).toBeVisible();
  await expect(page.getByText('latest')).toBeVisible();
  await expect(page.getByText(label)).toBeVisible();
  // The JSON summary's target_classes field is the fully-expanded IRI (no prefix survives
  // server-side JSON serialization), but the raw SHACL panel below is the stored Turtle
  // returned verbatim - see `shacl_validation::negotiate_rdf`'s Turtle-to-Turtle short-circuit -
  // so it keeps this test's own `ex:` prefix.
  await expect(page.getByText('InspectedThing', { exact: true })).toBeVisible();

  // Computed server-side at release time via RDF Dataset Canonicalization - see
  // shacl_validation::canonical_hash.
  await expect(page.getByText('Content hash')).toBeVisible();
  await expect(page.locator('code.schema-version-detail__content-hash')).toContainText(
    /^sha256:[0-9a-f]{64}$/,
  );

  // Both the diagram and raw Turtle sections are collapsed by default - a large schema's
  // content would otherwise dominate the page before either is even asked for.
  await expect(page.locator('.schema-shape-diagram')).toBeHidden();
  await expect(page.locator('pre')).toBeHidden();

  // The shape diagram (see @health-ri/shacl-viewer) parses this same stored document into a
  // box-and-line diagram: one box for ex:Shape (no sh:name of its own, so its local name "Shape"
  // is the box heading) with dct:title as a property row inside it.
  await page.getByText('Diagram', { exact: true }).click();
  await expect(page.locator('.schema-shape-diagram')).toBeVisible();
  await expect(page.locator('.schema-shape-diagram__title')).toHaveText('Shape');
  await expect(page.locator('.schema-shape-diagram__property')).toHaveText('title');

  await page.getByText('Raw Turtle', { exact: true }).click();
  await expect(page.locator('pre')).toContainText('ex:InspectedThing');

  await page.getByRole('link', { name: 'All versions' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/versions$/);
});

test('compares any two of a schema family releases', async ({ page }) => {
  const suffix = Date.now();
  const label = `E2E Comparable Schema ${suffix}`;

  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:ComparableThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] .
`);
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
  await page.getByRole('button', { name: 'Confirm release' }).click();
  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();

  await page.getByRole('link', { name: 'Start one' }).click();
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:ComparableThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] ;
    sh:property [ sh:path dct:description ; sh:minCount 1 ] .
`);
  await page.getByRole('button', { name: 'Start draft' }).click();
  await page.getByRole('link', { name: 'Edit draft' }).click();
  await page.getByLabel('New version').fill('1.1.0');
  await page.getByRole('button', { name: 'Release version' }).click();
  await page.getByRole('button', { name: 'Confirm release' }).click();
  await expect(page.getByRole('cell', { name: '1.1.0' })).toBeVisible();

  await page.getByRole('link', { name: 'Compare versions' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/versions\/compare$/);

  // Defaults to the two most recent (only) versions: 1.0.0 -> 1.1.0.
  await expect(page.getByText('purl.org/dc/terms/description')).toBeVisible();
  await expect(page.getByText('No changes.')).toHaveCount(0);

  // Picking the same version on both sides is a legitimate (if trivial) comparison, and updates
  // the URL so the exact comparison shown stays bookmarkable.
  await page.getByLabel('To').selectOption('1.0.0');
  await expect(page).toHaveURL(/[?&]to=1\.0\.0(&|$)/);
  await expect(page.getByText('No changes.')).toBeVisible();
});

test('a new draft starts from the released version, not from an empty form', async ({ page }) => {
  const suffix = Date.now();
  const label = `E2E Evolving Schema ${suffix}`;

  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:EvolvingThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] .
`);
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();
  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
  await page.getByRole('button', { name: 'Confirm release' }).click();
  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();

  await page.getByRole('link', { name: 'Start one' }).click();
  await expect(page.getByRole('heading', { name: 'Start a draft' })).toBeVisible();
  await expect(page.getByLabel('Label')).toHaveValue(label);
  await expect(page.getByLabel('SHACL document')).toHaveValue(/ex:EvolvingThing/);
});

test('names the records a release would break, by title', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Breaking Schema ${suffix}`,
    `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:BreakingThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] .
`,
  );
  await createResource(
    request,
    schema.id,
    `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<urn:e2e:breaking:${suffix}> a ex:BreakingThing ; dct:title "Affected record ${suffix}" .
`,
  );

  await page.goto(`/schemas/${schema.id}/draft`);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:BreakingThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] ;
    sh:property [ sh:path dct:description ; sh:minCount 1 ] .
`);
  await page.getByRole('button', { name: 'Start draft' }).click();
  await expect(page.getByText('Draft opened.')).toBeVisible();
  await page.goto(`/schemas/${schema.id}/draft`);

  await expect(page.getByText('1 record would stop conforming')).toBeVisible();
  await expect(page.getByRole('link', { name: `Affected record ${suffix}` })).toBeVisible();
  await expect(page.getByText('Releasing changes no record')).toBeVisible();
});

// The schema curator's finding: with a record still on 1.0.0 after 1.1.0 was released, the next
// draft's preview said "0 of 0", because only records on the latest version were checked.
test('checks the records still on an older version too, saying which version each is on', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const shape = (extra: string) => `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:LaggingThing ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] ${extra} .
`;
  const schema = await createReleasedSchema(request, `E2E Lagging Schema ${suffix}`, shape(''));
  await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> .
<urn:e2e:lagging:${suffix}> a ex:LaggingThing ; dct:title "Record on 1.0.0 ${suffix}" .`,
  );
  // 1.1.0 adds an optional field; the record stays on 1.0.0.
  await releaseNextVersion(
    request,
    schema.id,
    '1.1.0',
    shape('; sh:property [ sh:path dct:subject ]'),
  );

  await page.goto(`/schemas/${schema.id}/draft`);
  await page
    .getByLabel('SHACL document')
    .fill(shape('; sh:property [ sh:path dct:description ; sh:minCount 1 ]'));
  await page.getByRole('button', { name: 'Start draft' }).click();
  await expect(page.getByText('Draft opened.')).toBeVisible();
  await page.goto(`/schemas/${schema.id}/draft`);

  await expect(
    page.getByText('0 of 1 record on any version of this schema would conform to it'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: `Record on 1.0.0 ${suffix}` })).toBeVisible();
  await expect(page.getByText('(on v1.0.0)')).toBeVisible();
});
