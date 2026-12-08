import { test, expect } from '@playwright/test';
import {
  alphaMetadataPoint,
  betaMetadataPoint,
  facetValues,
  ISSUED_PATH,
  nestedCatalog,
  parentCatalog,
  RECORDS_PATH,
  registerSource,
  search,
  searchFields,
  searchRaw,
  THEME_PATH,
  TITLE_PATH,
} from './support/federation-api';
import {
  arrangeFederation,
  tearDownFederation,
  type Dataset,
  type Registered,
} from './support/topology';

/**
 * Federated search over the topology in playwright.config.mts: the parent catalog (the client's
 * own API) has the alpha Metadata Point and a nested catalog as sources, and the nested catalog has alpha
 * and beta. So alpha's dataset reaches the parent along two paths, and beta's only through the
 * nested catalog. These specs drive the catalog's API directly; the search page's own specs
 * (search.spec.ts) build on the same topology. A search is free text and facets (a field with the
 * values to pick, or a range); a nested catalog is sent the same search and runs it against its
 * own sources, and the same goes for what a facet offers.
 */

test.describe.configure({ mode: 'serial' });

// Everything registered by this file, removed afterwards.
let registered: Registered[] = [];
let alphaDataset: Dataset;
let betaDataset: Dataset;
// Unique to this run: the Metadata Points' and catalogs' databases persist across runs.
const run = Date.now();

test.beforeAll(async ({ request }) => {
  ({ alphaDataset, betaDataset, registered } = await arrangeFederation(request, run));
});

test.afterAll(async ({ request }) => {
  await tearDownFederation(request, registered);
});

test('finds datasets from a Metadata Point and from Metadata Points behind a nested catalog', async ({
  request,
}) => {
  const { results, sources } = await search(request, parentCatalog, {
    text: `Federation ${run}`,
  });

  expect(results.map((result) => result.iri).sort()).toEqual([alphaDataset.iri, betaDataset.iri]);
  expect(sources.map(({ label, status }) => [label, status])).toEqual([
    ['E2E alpha', 'answered'],
    ['E2E nested', 'answered'],
  ]);
});

test('says how the Metadata Points behind a nested catalog fared', async ({ request }) => {
  const { sources } = await search(request, parentCatalog, { text: `Federation ${run}` });

  const nested = sources.find(({ label }) => label === 'E2E nested');
  expect(nested?.children.map(({ label, status }) => [label, status])).toEqual([
    ['E2E alpha', 'answered'],
    ['E2E beta', 'answered'],
  ]);
});

test('shows each result with its filtered values, named by the schema, and where it was found', async ({
  request,
}) => {
  const { results } = await search(request, parentCatalog, {
    text: `Federation ${run}`,
    facets: [
      { kind: 'values', field_path: TITLE_PATH, values: [alphaDataset.title, betaDataset.title] },
    ],
  });

  const alpha = results.find((result) => result.iri === alphaDataset.iri);
  const beta = results.find((result) => result.iri === betaDataset.iri);

  expect(alpha?.values).toEqual([
    { path: TITLE_PATH, name: 'Title', values: [alphaDataset.title] },
  ]);
  // Alpha reaches the parent along two paths but is one result at one Metadata Point.
  expect(alpha?.found_at.map((origin) => origin.base_url)).toEqual([alphaMetadataPoint.baseUrl]);
  expect(beta?.found_at.map((origin) => origin.base_url)).toEqual([betaMetadataPoint.baseUrl]);
});

test('reports an unreachable source as failed without losing the others', async ({ request }) => {
  // Nothing listens on port 1.
  const unreachable = await registerSource(request, parentCatalog, 'E2E unreachable', {
    baseUrl: 'http://localhost:1',
    kind: 'metadata_point',
  });
  registered.push({ catalog: parentCatalog, source: unreachable });

  const { results, sources } = await search(request, parentCatalog, {
    text: `Federation ${run} alpha`,
  });

  expect(results.map((result) => result.iri)).toEqual([alphaDataset.iri]);
  expect(sources.find(({ label }) => label === 'E2E unreachable')?.status).toBe('failed');
  expect(sources.find(({ label }) => label === 'E2E alpha')?.status).toBe('answered');
});

test('terminates and adds nothing when two catalogs are registered with each other', async ({
  request,
}) => {
  const loop = await registerSource(request, nestedCatalog, 'E2E parent', parentCatalog);
  registered.push({ catalog: nestedCatalog, source: loop });

  const { results, sources } = await search(request, parentCatalog, {
    text: `Federation ${run} beta`,
  });

  expect(results.map((result) => result.iri)).toEqual([betaDataset.iri]);
  // The nested catalog didn't ask the parent again: it's on the request's path already.
  const nested = sources.find(({ label }) => label === 'E2E nested');
  expect(nested?.children.find(({ label }) => label === 'E2E parent')?.status).toBe('skipped_loop');
});

test('searches a newly registered source right away', async ({ request }) => {
  const query = { text: `federation ${run}` };
  const before = await search(request, parentCatalog, query);
  expect(before.sources.map(({ label }) => label)).not.toContain('E2E beta direct');

  const direct = await registerSource(request, parentCatalog, 'E2E beta direct', betaMetadataPoint);
  registered.push({ catalog: parentCatalog, source: direct });
  const after = await search(request, parentCatalog, query);

  expect(after.sources.find(({ label }) => label === 'E2E beta direct')?.status).toBe('answered');
});

test('refuses a search that names a field no source declares, saying why', async ({ request }) => {
  const response = await searchRaw(request, parentCatalog, {
    facets: [{ kind: 'values', field_path: 'urn:e2e:no-such-field', values: ['x'] }],
  });

  expect(response.status()).toBe(400);
  expect(await response.text()).toContain('urn:e2e:no-such-field');
});

test('refuses to filter a field the wrong way, saying why', async ({ request }) => {
  // Titles are text, so a range makes no sense.
  const response = await searchRaw(request, parentCatalog, {
    facets: [{ kind: 'range', field_path: TITLE_PATH, from: 'a', to: 'b' }],
  });

  expect(response.status()).toBe(400);
  expect(await response.text()).toContain('is filtered by picking values, not by a range');
});

test('matches any of the values picked for a field, across a Metadata Point and a nested catalog', async ({
  request,
}) => {
  const pick = async (themes: string[]) =>
    (
      await search(request, parentCatalog, {
        facets: [{ kind: 'values', field_path: THEME_PATH, values: themes }],
      })
    ).results.map((result) => result.iri);

  expect(await pick([alphaDataset.theme])).toEqual([alphaDataset.iri]);
  expect((await pick([alphaDataset.theme, betaDataset.theme])).sort()).toEqual([
    alphaDataset.iri,
    betaDataset.iri,
  ]);
});

test('filters by a date range and a number range, both ends included', async ({ request }) => {
  const within = async (facet: { field_path: string; from?: string; to?: string }) =>
    (
      await search(request, parentCatalog, {
        text: `Federation ${run}`,
        facets: [{ kind: 'range', ...facet }],
      })
    ).results.map((result) => result.iri);

  expect(await within({ field_path: ISSUED_PATH, from: alphaDataset.issued })).toEqual([
    alphaDataset.iri,
  ]);
  expect(await within({ field_path: ISSUED_PATH, to: betaDataset.issued })).toEqual([
    betaDataset.iri,
  ]);
  expect(await within({ field_path: RECORDS_PATH, from: '100', to: '1000' })).toEqual([
    alphaDataset.iri,
  ]);
});

test('offers the values a field has, merged across a Metadata Point and the Metadata Points behind a nested catalog', async ({
  request,
}) => {
  const themes = await facetValues(request, parentCatalog, {
    field_path: THEME_PATH,
    contains: String(run),
  });

  expect(themes.values).toEqual([betaDataset.theme, alphaDataset.theme].sort());
  expect(themes.complete).toBe(true);
  // The Metadata Points behind the nested catalog answered too.
  const nested = themes.sources.find(({ label }) => label === 'E2E nested');
  for (const label of ['E2E alpha', 'E2E beta']) {
    expect(nested?.children.find((child) => child.label === label)?.status).toBe('answered');
  }
});

test("offers a number field's bounds across the federation", async ({ request }) => {
  const { bounds } = await facetValues(request, parentCatalog, { field_path: RECORDS_PATH });

  // Other runs' datasets are there too, so only check this run's lie within them.
  expect(bounds?.min).toBeLessThanOrEqual(alphaDataset.records);
  expect(bounds?.max).toBeGreaterThanOrEqual(betaDataset.records);
});

test("keeps a user's search behind login but lets a catalog that has this one as a source in", async ({
  request,
}) => {
  const body = { text: `Federation ${run} beta` };

  const asAnonymousUser = await request.post(`${nestedCatalog.baseUrl}/api/search`, { data: body });
  const asAnotherCatalog = await request.post(`${nestedCatalog.baseUrl}/api/federation/search`, {
    data: body,
  });

  expect(asAnonymousUser.status()).toBe(401);
  expect(asAnotherCatalog.ok()).toBe(true);

  const valuesRequest = { data: { field_path: THEME_PATH } };
  const valuesAsUser = await request.post(
    `${nestedCatalog.baseUrl}/api/search/facet-values`,
    valuesRequest,
  );
  const valuesAsCatalog = await request.post(
    `${nestedCatalog.baseUrl}/api/federation/facet-values`,
    valuesRequest,
  );
  expect(valuesAsUser.status()).toBe(401);
  expect(valuesAsCatalog.ok()).toBe(true);
});

test('offers one merged field for the schemas of a Metadata Point and of the Metadata Points behind a nested catalog', async ({
  request,
}) => {
  const { fields, sources } = await searchFields(request, parentCatalog);

  // Every fixture schema declares the same dct:title property the same way: one field, not one
  // per schema and source, however many runs' schemas the Metadata Points hold.
  const title = fields.filter((field) => field.path === TITLE_PATH);
  expect(title).toHaveLength(1);
  expect(title[0].has_datatype_conflict).toBe(false);
  expect(title[0].representative_shape.name).toBe('Title');
  // Who declares it is read down to the Metadata Points, including those only a nested catalog knows.
  expect(title[0].origins.map((origin) => origin.label)).toEqual(
    expect.arrayContaining(['E2E alpha', 'E2E beta']),
  );
  // Every resource has a title, so the field is in use, including through the nested catalog.
  expect(title[0].in_use).toBe(true);
  expect(sources.find(({ label }) => label === 'E2E alpha')?.status).toBe('answered');
});
