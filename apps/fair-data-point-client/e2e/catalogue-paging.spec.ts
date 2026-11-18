import { expect, test } from '@playwright/test';
import {
  createReleasedSchema,
  createResource,
  createUnlinkedResource,
  listResources,
  updateResource,
} from './support/api-client';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

ex:PagingShape a sh:NodeShape ;
    sh:targetClass ex:PagingThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`;

const PREFIXES = '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ';

const turtle = (id: string, title: string): string =>
  `${PREFIXES}<urn:e2e:paging:${id}> a ex:PagingThing ; dct:title "${title}" .`;

test('pages through a long result, keeping the page in the URL', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Paging ${suffix}`, SHACL);
  for (let index = 1; index <= 12; index++) {
    const number = String(index).padStart(2, '0');
    await createResource(
      request,
      schema.id,
      turtle(`${suffix}:${number}`, `Item ${number} ${suffix}`),
    );
  }

  await page.goto(`/resources?schema=${schema.id}&per_page=10`);

  const cards = page.locator('.resource-card-list__item');
  await expect(cards).toHaveCount(10);
  await expect(page.getByText('Showing 1–10 of 12')).toBeVisible();
  const pages = page.getByRole('navigation', { name: 'Pages of resources' });
  await expect(pages.getByRole('button', { name: 'Page 1' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(pages.getByRole('button', { name: 'Previous' })).toBeDisabled();

  await pages.getByRole('button', { name: 'Next' }).click();

  await expect(page).toHaveURL((url) => url.searchParams.get('page') === '2');
  await expect(cards).toHaveCount(2);
  await expect(page.getByText('Showing 11–12 of 12')).toBeVisible();
  await expect(pages.getByRole('button', { name: 'Next' })).toBeDisabled();

  // A reload, or a shared link, lands on the same page.
  await page.reload();
  await expect(cards).toHaveCount(2);

  await pages.getByRole('button', { name: 'Page 1' }).click();
  await expect(cards).toHaveCount(10);
  await expect(page).toHaveURL((url) => !url.searchParams.has('page'));
});

test('a bigger page size shows everything at once and drops the page buttons', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Page size ${suffix}`, SHACL);
  for (let index = 1; index <= 12; index++) {
    await createResource(
      request,
      schema.id,
      turtle(`${suffix}:${index}`, `Entry ${index} ${suffix}`),
    );
  }
  await page.goto(`/resources?schema=${schema.id}&per_page=10&page=2`);
  const cards = page.locator('.resource-card-list__item');
  await expect(cards).toHaveCount(2);

  await page.getByLabel('Per page').selectOption('25');

  await expect(cards).toHaveCount(12);
  await expect(page).toHaveURL((url) => !url.searchParams.has('page'));
  await expect(page.getByRole('navigation', { name: 'Pages of resources' })).toHaveCount(0);
});

test('narrowing the list starts again at the first page', async ({ page, request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Page reset ${suffix}`, SHACL);
  for (let index = 1; index <= 12; index++) {
    await createResource(
      request,
      schema.id,
      turtle(`${suffix}:${index}`, `Row ${index} ${suffix}`),
    );
  }
  await page.goto(`/resources?schema=${schema.id}&per_page=10&page=2`);
  await expect(page.locator('.resource-card-list__item')).toHaveCount(2);

  await page.getByRole('searchbox', { name: 'Search resources' }).fill(`Row 1 ${suffix}`);
  await page.getByRole('button', { name: 'Search', exact: true }).click();

  await expect(page).toHaveURL((url) => !url.searchParams.has('page'));
  await expect(page.getByRole('link', { name: `Row 1 ${suffix}` })).toBeVisible();
});

test('sorts by title in either direction, and keeps the order in the URL', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Sort ${suffix}`, SHACL);
  for (const name of ['Bravo', 'Alpha', 'Charlie']) {
    await createResource(request, schema.id, turtle(`${suffix}:${name}`, `${name} ${suffix}`));
  }
  await page.goto(`/resources?schema=${schema.id}`);
  const titles = page.locator('.resource-card-list__title');
  // Newest first by default: the last one created comes first.
  await expect(titles.first()).toHaveText(`Charlie ${suffix}`);

  await page.getByLabel('Sort by').selectOption({ label: 'Title A to Z' });

  await expect(page).toHaveURL((url) => url.searchParams.get('sort') === 'title-asc');
  await expect(titles).toHaveText([`Alpha ${suffix}`, `Bravo ${suffix}`, `Charlie ${suffix}`]);

  await page.getByLabel('Sort by').selectOption({ label: 'Title Z to A' });
  await expect(titles).toHaveText([`Charlie ${suffix}`, `Bravo ${suffix}`, `Alpha ${suffix}`]);

  await page.reload();
  await expect(page.getByLabel('Sort by')).toHaveValue('title-desc');
  await expect(titles.first()).toHaveText(`Charlie ${suffix}`);
});

test('finds the resources with no schema, and the ones not updated since a day', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Linked ${suffix}`, SHACL);
  await createResource(request, schema.id, turtle(`${suffix}:linked`, `Linked ${suffix}`));
  await createUnlinkedResource(request, turtle(`${suffix}:loose`, `Loose ${suffix}`));

  await page.goto(`/resources?q=${suffix}`);
  await expect(page.getByRole('link', { name: `Linked ${suffix}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Loose ${suffix}` })).toBeVisible();

  // The record-keeping filters are folded away until asked for.
  await page.getByText('Record keeping').click();
  await page.getByLabel('Without a schema').check();

  await expect(page).toHaveURL((url) => url.searchParams.get('no_schema') === 'true');
  await expect(page.getByRole('link', { name: `Loose ${suffix}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Linked ${suffix}` })).toHaveCount(0);

  // Nothing created just now was last updated before the year 2000...
  await page.getByLabel('Without a schema').uncheck();
  await page.getByLabel('Last updated before').fill('2000-01-01');
  await page.getByLabel('Last updated before').blur();
  await expect(page).toHaveURL((url) => url.searchParams.get('updated_before') === '2000-01-01');
  await expect(page.getByText('No resources match these filters.')).toBeVisible();

  // ...but everything was last updated before the end of next year.
  const nextYear = new Date().getFullYear() + 1;
  await page.getByLabel('Last updated before').fill(`${nextYear}-12-31`);
  await page.getByLabel('Last updated before').blur();
  await expect(page.getByRole('link', { name: `Linked ${suffix}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Loose ${suffix}` })).toBeVisible();

  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has('updated_before'));
});

const TITLE = 'http://purl.org/dc/terms/title';

test('pages a result a field filter has narrowed, with the total of the narrowed list', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Facet paging ${suffix}`, SHACL);
  // Twelve resources share a title, three do not: the field filter keeps the twelve.
  for (let index = 1; index <= 12; index++) {
    await createResource(request, schema.id, turtle(`${suffix}:a${index}`, `Shared ${suffix}`));
  }
  for (let index = 1; index <= 3; index++) {
    await createResource(request, schema.id, turtle(`${suffix}:b${index}`, `Other ${suffix}`));
  }

  const query = new URLSearchParams({ schema_ids: schema.id, page_size: '10', page: '2' });
  query.append('facet_value', `${TITLE}|Shared ${suffix}`);
  const { status, body } = await listResources(request, query);

  expect(status).toBe(200);
  expect(body).toMatchObject({ total: 12, page: 2, page_size: 10 });
  expect((body as { items: unknown[] }).items).toHaveLength(2);

  // The catalogue shows the same: the narrowed total, and its second page.
  await page.goto(
    `/resources?schema=${schema.id}&per_page=10&page=2&v=${encodeURIComponent(`${TITLE}|Shared ${suffix}`)}`,
  );
  await expect(page.locator('.resource-card-list__item')).toHaveCount(2);
  await expect(page.getByText('Showing 11–12 of 12')).toBeVisible();
});

test('filters on dates, date-times and numbers by what they are, not by how they read', async ({
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Facet ranges ${suffix}`, SHACL);
  const ISSUED = 'http://purl.org/dc/terms/issued';
  const SIZE = 'http://www.w3.org/ns/dcat#byteSize';
  const document = (id: string, issued: string, size: string): string =>
    `${PREFIXES}@prefix xsd: <http://www.w3.org/2001/XMLSchema#> . @prefix dcat: <http://www.w3.org/ns/dcat#> .
<urn:e2e:paging:${id}> a ex:PagingThing ; dct:title "Ranges ${suffix}" ;
  dct:issued ${issued} ; dcat:byteSize "${size}"^^xsd:integer .`;
  const early = await createResource(
    request,
    schema.id,
    document(`${suffix}:early`, '"2019-12-31"^^xsd:date', '9'),
  );
  // A date-time counts by its date, a number by its value (10 is more than 9).
  const middle = await createResource(
    request,
    schema.id,
    document(`${suffix}:middle`, '"2020-06-01T23:59:59Z"^^xsd:dateTime', '10'),
  );
  const late = await createResource(
    request,
    schema.id,
    document(`${suffix}:late`, '"2021-01-01"^^xsd:date', '100'),
  );

  const idsFor = async (name: string, value: string): Promise<string[]> => {
    const query = new URLSearchParams({ schema_ids: schema.id });
    query.append(name, value);
    const { body } = await listResources(request, query);
    return (body as { items: { id: string }[] }).items.map((item) => item.id).sort();
  };

  expect(await idsFor('facet_range', `${ISSUED}|2020-01-01|2020-12-31`)).toEqual([middle]);
  expect(await idsFor('facet_range', `${ISSUED}|2020-06-01|`)).toEqual([late, middle].sort());
  expect(await idsFor('facet_range', `${ISSUED}||2019-12-31`)).toEqual([early]);
  expect(await idsFor('facet_range', `${SIZE}|10|99`)).toEqual([middle]);
  expect(await idsFor('facet_range', `${SIZE}|10.5|`)).toEqual([late]);

  // A picked value is compared as text, so "10" finds the size that is written 10.
  expect(await idsFor('facet_value', `${SIZE}|10`)).toEqual([middle]);
});

test('an edit is seen by the field filters at once', async ({ request }) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Facet edit ${suffix}`, SHACL);
  const id = await createResource(request, schema.id, turtle(`${suffix}:edit`, `Before ${suffix}`));
  const idsFor = async (title: string): Promise<string[]> => {
    const query = new URLSearchParams({ schema_ids: schema.id });
    query.append('facet_value', `${TITLE}|${title}`);
    const { body } = await listResources(request, query);
    return (body as { items: { id: string }[] }).items.map((item) => item.id);
  };

  expect(await idsFor(`Before ${suffix}`)).toEqual([id]);

  await updateResource(request, id, turtle(`${suffix}:edit`, `After ${suffix}`));

  expect(await idsFor(`Before ${suffix}`)).toEqual([]);
  expect(await idsFor(`After ${suffix}`)).toEqual([id]);
});

test('the server refuses a page that makes no sense, and caps what a page can hold', async ({
  request,
}) => {
  for (const bad of [{ page: '0' }, { page_size: '0' }, { page_size: '101' }]) {
    const { status } = await listResources(request, new URLSearchParams(bad));
    expect(status, JSON.stringify(bad)).toBe(400);
  }
  const { status, body } = await listResources(request, new URLSearchParams({ page_size: '100' }));
  expect(status).toBe(200);
  expect((body as { items: unknown[] }).items.length).toBeLessThanOrEqual(100);
});

test('the server refuses a field filter it cannot read', async ({ request }) => {
  for (const [name, value] of [
    ['facet_value', 'no-separator'],
    ['facet_value', 'not an iri|x'],
    ['facet_range', `${TITLE}|2020-01-01|5`],
  ]) {
    const query = new URLSearchParams();
    query.append(name, value);
    const { status } = await listResources(request, query);
    expect(status, `${name}=${value}`).toBe(400);
  }
});
