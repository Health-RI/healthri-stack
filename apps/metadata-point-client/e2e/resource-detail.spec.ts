import { expect, test } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';
import { openRdfTab } from './support/resource-page';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:DetailShape a sh:NodeShape ;
    sh:targetClass ex:DetailThing ;
    sh:property [ sh:path dct:title ; sh:name "Name" ; sh:order 1 ] ;
    sh:property [ sh:path dct:publisher ; sh:name "Published by" ; sh:order 0 ] .
`;

const PREFIXES =
  '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ' +
  '@prefix foaf: <http://xmlns.com/foaf/0.1/> . ';

test("reads the resource by its schema's names, with linked nodes by label and a way back up", async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Detail Schema ${suffix}`, SHACL);
  const title = `Detail resource ${suffix}`;
  const resourceId = await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:detail:${suffix}> a ex:DetailThing ; dct:title "${title}" ; ` +
      `dct:publisher <urn:e2e:org:${suffix}> ; ex:code "C-${suffix}" .\n` +
      `<urn:e2e:org:${suffix}> a foaf:Agent ; foaf:name "Org ${suffix}" .`,
  );

  await page.goto(`/resources/${resourceId}`);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(page.getByText(`Conforms to E2E Detail Schema ${suffix} v1.0.0`)).toBeVisible();

  // The schema's names and order come first, then what it has no shape for.
  const terms = page.locator('mdp-resource-overview dt');
  await expect(terms).toHaveText(['Published by', 'Name', 'code']);
  // A linked node shows its own label, not its IRI.
  await expect(page.locator('mdp-resource-overview dd').first()).toHaveText(`Org ${suffix}`);
  await expect(page.locator('pre')).toHaveCount(0);

  await openRdfTab(page);
  await expect(page.locator('pre')).toContainText(`urn:e2e:org:${suffix}`);

  // The breadcrumb leads back to the catalogue, narrowed to this kind of resource.
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Detail thing' })
    .click();
  await expect(page).toHaveURL((url) => url.searchParams.get('type') === 'urn:e2e:DetailThing');
  await expect(page.getByRole('link', { name: title })).toBeVisible();
});

test('moves between the tabs with the arrow keys', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Detail Tabs ${suffix}`, SHACL);
  const resourceId = await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:detail:tabs:${suffix}> a ex:DetailThing ; dct:title "Tabs ${suffix}" .`,
  );

  await page.goto(`/resources/${resourceId}`);
  await page.getByRole('tab', { name: 'Overview' }).focus();
  await page.keyboard.press('ArrowRight');

  await expect(page.getByRole('tab', { name: 'RDF', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('pre')).toBeVisible();
});

test('reached through a schema, the breadcrumb starts at the schemas', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Detail Scoped ${suffix}`, SHACL);
  const resourceId = await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:detail:scoped:${suffix}> a ex:DetailThing ; dct:title "Scoped ${suffix}" .`,
  );

  await page.goto(`/schemas/${schema.id}/resources/${resourceId}`);

  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumbs.getByRole('link', { name: 'Schemas' })).toBeVisible();
  await expect(crumbs.getByRole('link', { name: `E2E Detail Scoped ${suffix}` })).toBeVisible();
});

test('shows a linked term by a readable name, with its full address behind it', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Readable ${suffix}`,
    `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .
ex:ReadableShape a sh:NodeShape ;
    sh:targetClass ex:ReadableThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`,
  );
  const access = 'http://publications.europa.eu/resource/authority/access-right/PUBLIC';
  const id = await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
<urn:e2e:readable:${suffix}> a ex:ReadableThing ; dct:title "Readable ${suffix}" ;
  dct:accessRights <${access}> ;
  ex:contact [ vcard:fn "Data Office" ; vcard:hasEmail <mailto:office-${suffix}@example.org> ] .`,
  );

  await page.goto(`/resources/${id}`);

  // The key facts repeat it above the overview; this reads the overview's own link.
  const link = page
    .locator('mdp-resource-overview')
    .getByRole('link', { name: 'Public', exact: true });
  await expect(link).toHaveAttribute('href', access);
  await expect(link).toHaveAttribute('title', access);
  await expect(page.getByText(access, { exact: true })).toHaveCount(0);
  // The contact's address is labelled "email", not by the vocabulary's own term.
  await expect(page.getByText('email', { exact: true })).toBeVisible();
  await expect(page.getByText('has email')).toHaveCount(0);
});
