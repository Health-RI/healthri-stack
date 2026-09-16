import { test, expect } from '@playwright/test';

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
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByRole('link', { name: 'View versions' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/versions$/);
  await expect(page.getByText('No versions have been released yet.')).toBeVisible();
  // The compatibility check is surfaced before a release is possible - a brand new draft has no
  // resources pinned to any prior version yet, so it trivially reports 0 of 0.
  await expect(
    page.getByText('existing resources would still conform if this draft were released now.'),
  ).toBeVisible();

  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();

  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();
  await expect(page.getByText('No draft is currently open for this schema.')).toBeVisible();

  // Now shows up via schema-list/schema-detail, since it's a released version.
  await page.goto('/schemas');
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
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByRole('link', { name: 'View versions' }).click();
  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();

  await page.getByRole('link', { name: 'Start one' }).click();
  await expect(page.getByRole('heading', { name: 'Start a new draft' })).toBeVisible();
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
  await page.getByRole('button', { name: 'Open draft' }).click();
  // Opening a fresh draft navigates to schema-detail, not back to the (now edit-mode) editor.
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+$/);

  await page.getByRole('link', { name: 'Versions' }).click();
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
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByRole('link', { name: 'View versions' }).click();
  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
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
  await expect(page.getByText('urn:e2e:InspectedThing')).toBeVisible();

  // Computed server-side at release time via RDF Dataset Canonicalization - see
  // shacl_validation::canonical_hash.
  await expect(page.getByText('Content hash')).toBeVisible();
  await expect(page.locator('code.schema-version-detail__content-hash')).toContainText(
    /^sha256:[0-9a-f]{64}$/,
  );

  // Both the diagram and raw Turtle sections are collapsed by default - a large schema's
  // content would otherwise dominate the page before either is even asked for.
  await expect(page.locator('.schema-shape-diagram')).not.toBeVisible();
  await expect(page.locator('pre')).not.toBeVisible();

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
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByRole('link', { name: 'View versions' }).click();
  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();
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
  await page.getByRole('button', { name: 'Open draft' }).click();
  await page.getByRole('link', { name: 'Versions' }).click();
  await page.getByLabel('New version').fill('1.1.0');
  await page.getByRole('button', { name: 'Release version' }).click();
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
