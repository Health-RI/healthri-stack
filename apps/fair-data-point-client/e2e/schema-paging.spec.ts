import { expect, test } from '@playwright/test';
import { callApi, createReleasedSchema } from './support/api-client';
import { chooseSchema } from './support/schema-picker';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .
ex:PagedShape a sh:NodeShape ;
    sh:targetClass ex:PagedThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`;

/** Twelve schemas whose labels share a prefix, so a search narrows the list to exactly them. */
async function createTwelveSchemas(
  request: Parameters<typeof createReleasedSchema>[0],
  prefix: string,
): Promise<void> {
  for (let index = 10; index <= 21; index++) {
    await createReleasedSchema(request, `${prefix} ${index}`, SHACL);
  }
}

test('pages the schema list on the server, with the search, order and page in the link', async ({
  page,
  request,
}) => {
  const prefix = `E2E Paged Schemas ${Date.now()}`;
  await createTwelveSchemas(request, prefix);

  await page.goto(`/schemas?q=${encodeURIComponent(prefix)}&per_page=10`);

  await expect(page.locator('table.schema-list tbody tr')).toHaveCount(10);
  await expect(page.getByText('Showing 1–10 of 12')).toBeVisible();
  // Named A to Z by default: 10 to 19 on the first page.
  await expect(page.getByRole('link', { name: `${prefix} 10`, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: `${prefix} 20`, exact: true })).toHaveCount(0);

  await page
    .getByRole('navigation', { name: 'Pages of schemas' })
    .getByRole('button', { name: 'Page 2' })
    .click();

  await expect(page).toHaveURL((url) => url.searchParams.get('page') === '2');
  await expect(page.locator('table.schema-list tbody tr')).toHaveCount(2);
  await expect(page.getByRole('link', { name: `${prefix} 20`, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: `${prefix} 21`, exact: true })).toBeVisible();

  // Reordering returns to the first page, now Z to A: 21 first.
  await page.getByLabel('Sort by').selectOption({ label: 'Name Z to A' });
  await expect(page).toHaveURL((url) => url.searchParams.get('page') === null);
  await expect(page.locator('table.schema-list tbody tr').first()).toContainText(`${prefix} 21`);
});

test('a page past the end shows the last one', async ({ page, request }) => {
  const prefix = `E2E Past The End ${Date.now()}`;
  await createTwelveSchemas(request, prefix);

  await page.goto(`/schemas?q=${encodeURIComponent(prefix)}&per_page=10&page=99`);

  await expect(page.locator('table.schema-list tbody tr')).toHaveCount(2);
  await expect(page.getByText('Showing 11–12 of 12')).toBeVisible();
});

test('the server refuses a page that makes no sense, for schemas and for versions', async ({
  request,
}) => {
  for (const query of ['page=0', 'page_size=0', 'page_size=101', 'ids=not-an-id']) {
    const response = await callApi(request, `/metadata-schemas?${query}`);
    expect(response.status, query).toBe(400);
  }

  const schema = await createReleasedSchema(request, `E2E Versions Page ${Date.now()}`, SHACL);
  for (const query of ['page=0', 'page_size=101']) {
    const response = await callApi(request, `/metadata-schemas/${schema.id}/versions?${query}`);
    expect(response.status, query).toBe(400);
  }
  const versions = await callApi(request, `/metadata-schemas/${schema.id}/versions`);
  expect(JSON.parse(versions.text)).toMatchObject({ total: 1, page: 1 });
});

test('the schema picker finds schemas by searching, a short page at a time', async ({
  page,
  request,
}) => {
  const prefix = `E2E Picker Schemas ${Date.now()}`;
  await createTwelveSchemas(request, prefix);

  await page.goto('/resources');
  const search = page.getByLabel('Schema(s)', { exact: true });

  // Twelve match; ten are shown, and it says so.
  await search.fill(prefix);
  await expect(page.getByRole('button', { name: `${prefix} 10 v1.0.0` })).toBeVisible();
  await expect(page.getByText('Showing 10 of 12. Type to narrow them.')).toBeVisible();
  await expect(page.getByRole('button', { name: `${prefix} 20 v`, pressed: false })).toHaveCount(0);

  // Typing the rest narrows to the one, which can then be chosen; the choice is in the URL and is
  // named as a chip.
  await chooseSchema(page, 'Schema(s)', `${prefix} 20`);
  await expect(page).toHaveURL((url) => url.searchParams.getAll('schema').length === 1);
  await expect(page.getByRole('button', { name: `Remove ${prefix} 20 v1.0.0` })).toBeVisible();

  await page.getByRole('button', { name: `Remove ${prefix} 20 v1.0.0` }).click();
  await expect(page).toHaveURL((url) => url.searchParams.getAll('schema').length === 0);
});
