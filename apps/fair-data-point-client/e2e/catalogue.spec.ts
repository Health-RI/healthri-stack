import { expect, test } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

ex:CatalogueShape a sh:NodeShape ;
    sh:targetClass ex:CatalogueThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`;

const PREFIXES = '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ';

test('shows each resource by its title and type, never by its id', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Catalogue Cards ${suffix}`, SHACL);
  const title = `Cohort registry ${suffix}`;
  const id = await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:catalogue:${suffix}> a ex:CatalogueThing ; dct:title "${title}" ; ` +
      `dct:description "Describes the cohort ${suffix}" .`,
  );

  await page.goto(`/resources?schema=${schema.id}`);

  const card = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: title }) });
  await expect(card).toContainText('Catalogue thing');
  await expect(card).toContainText(`E2E Catalogue Cards ${suffix} v1.0.0`);
  await expect(card).toContainText(`Describes the cohort ${suffix}`);
  await expect(card).not.toContainText(id);
});

test('names a resource with no title "Untitled resource" and shows where a search matched', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Catalogue Untitled ${suffix}`, SHACL);
  await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:catalogue:untitled:${suffix}> a ex:CatalogueThing ; ex:code "REF-${suffix}-A" .`,
  );

  await page.goto(`/resources?schema=${schema.id}`);
  await page.getByRole('searchbox', { name: 'Search resources' }).fill(`ref-${suffix}`);
  await page.getByRole('button', { name: 'Search', exact: true }).click();

  const card = page.getByRole('listitem').filter({ hasText: 'Untitled resource' });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Matches:');
  await expect(card.locator('mark')).toHaveText(`REF-${suffix}`);
});

test('narrows by type, and keeps the type in the URL', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Catalogue Types ${suffix}`, SHACL);
  const typeIri = `urn:e2e:Kind${suffix}`;
  await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:catalogue:kind:${suffix}> a <${typeIri}> ; dct:title "Of the kind ${suffix}" .`,
  );
  await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:catalogue:plain:${suffix}> a ex:CatalogueThing ; dct:title "Of another kind ${suffix}" .`,
  );

  await page.goto(`/resources?schema=${schema.id}`);
  await expect(page.getByRole('link', { name: `Of another kind ${suffix}` })).toBeVisible();

  await page.locator('.catalogue__filters').getByLabel('Type').selectOption(typeIri);

  await expect(page).toHaveURL((url) => url.searchParams.get('type') === typeIri);
  await expect(page.getByRole('link', { name: `Of the kind ${suffix}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Of another kind ${suffix}` })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page.getByRole('link', { name: `Of another kind ${suffix}` })).toBeVisible();
});

test("lists only the signed-in user's resources under 'My resources'", async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Catalogue Mine ${suffix}`, SHACL);
  await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:catalogue:mine:${suffix}> a ex:CatalogueThing ; dct:title "Mine ${suffix}" .`,
  );

  await page.goto(`/resources?schema=${schema.id}`);
  await page.getByText('Record keeping').click();
  await page.getByLabel('My resources').check();

  await expect(page).toHaveURL((url) => url.searchParams.get('mine') === 'true');
  await expect(page.getByRole('link', { name: `Mine ${suffix}` })).toBeVisible();
  await expect(page.getByText('You ·')).toBeVisible();
});

test('puts the search before the record-keeping filters, which stay folded until one is on', async ({
  page,
}) => {
  await page.goto('/resources');
  const search = page.getByRole('searchbox', { name: 'Search resources' });
  const recordKeeping = page.getByText('Record keeping');
  await expect(search).toBeVisible();
  const searchTop = (await search.boundingBox())?.y ?? Infinity;
  const recordKeepingTop = (await recordKeeping.boundingBox())?.y ?? -Infinity;
  expect(searchTop).toBeLessThan(recordKeepingTop);
  await expect(page.getByLabel('Without a description')).toBeHidden();

  // A link that already narrows by one of them opens the box, so the reader sees why.
  await page.goto('/resources?no_description=true');
  await expect(page.getByLabel('Without a description')).toBeChecked();
  await expect(page.getByLabel('Without a description')).toBeVisible();
});

test('the old search page redirects to the catalogue, keeping its text search', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Catalogue Redirect ${suffix}`, SHACL);
  await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:catalogue:redirect:${suffix}> a ex:CatalogueThing ; dct:title "Redirected ${suffix}" .`,
  );

  await page.goto(`/search?q=redirected+${suffix}`);

  await expect(page).toHaveURL((url) => url.pathname === '/resources');
  await expect(page.getByRole('searchbox', { name: 'Search resources' })).toHaveValue(
    `redirected ${suffix}`,
  );
  await expect(page.getByRole('link', { name: `Redirected ${suffix}` })).toBeVisible();
});

test('says there is nothing to show when the filters match no resource', async ({ page }) => {
  await page.goto(`/resources?q=nothing-matches-${Date.now()}`);

  await expect(page.getByText('No resources match these filters.')).toBeVisible();
});
