import { test, expect } from '@playwright/test';
import {
  alphaFdp,
  betaFdp,
  nestedCatalog,
  parentCatalog,
  publishDataset,
  registerSource,
  removeSource,
  search,
  searchFields,
  searchRaw,
  titleContains,
  TITLE_PATH,
  type Node,
  type Source,
} from './support/federation-api';

/**
 * Federated search over the topology in playwright.config.mts: the parent catalog (the client's
 * own API) has the alpha FDP and a nested catalog as sources, and the nested catalog has alpha
 * and beta. So alpha's dataset reaches the parent along two paths, and beta's only through the
 * nested catalog. There's no search UI yet, so these specs drive the catalog's API directly; the
 * UI's own specs build on this topology. Searches are structured (a field, an operator, a value);
 * a nested catalog is sent the same search and runs it against its own sources.
 */

// Unique to this run: the FDPs' and catalogs' databases persist across runs.
const run = Date.now();
const alphaDataset = { iri: `urn:e2e:federation:${run}:alpha`, title: `Federation ${run} alpha` };
const betaDataset = { iri: `urn:e2e:federation:${run}:beta`, title: `Federation ${run} beta` };

test.describe.configure({ mode: 'serial' });

// Rows registered by this file, removed afterwards so dev catalogs aren't left pointing at
// e2e-only instances.
const registered: { catalog: Node; source: Source }[] = [];

test.beforeAll(async ({ request }) => {
  await publishDataset(request, alphaFdp, alphaDataset.iri, alphaDataset.title);
  await publishDataset(request, betaFdp, betaDataset.iri, betaDataset.title);

  const arrange: [Node, string, Node][] = [
    [nestedCatalog, 'E2E alpha', alphaFdp],
    [nestedCatalog, 'E2E beta', betaFdp],
    [parentCatalog, 'E2E alpha', alphaFdp],
    [parentCatalog, 'E2E nested', nestedCatalog],
  ];
  for (const [catalog, label, node] of arrange) {
    registered.push({ catalog, source: await registerSource(request, catalog, label, node) });
  }
});

test.afterAll(async ({ request }) => {
  for (const { catalog, source } of registered) {
    await removeSource(request, catalog, source);
  }
});

test('finds datasets from an FDP and from FDPs behind a nested catalog', async ({ request }) => {
  const { results, sources } = await search(request, parentCatalog, [
    titleContains(`Federation ${run}`),
  ]);

  expect(results.map((result) => result.iri).sort()).toEqual([alphaDataset.iri, betaDataset.iri]);
  expect(sources.map(({ label, status }) => [label, status])).toEqual([
    ['E2E alpha', 'answered'],
    ['E2E nested', 'answered'],
  ]);
});

test('says how the FDPs behind a nested catalog fared', async ({ request }) => {
  const { sources } = await search(request, parentCatalog, [titleContains(`Federation ${run}`)]);

  const nested = sources.find(({ label }) => label === 'E2E nested');
  expect(nested?.children.map(({ label, status }) => [label, status])).toEqual([
    ['E2E alpha', 'answered'],
    ['E2E beta', 'answered'],
  ]);
});

test('shows each result with its filtered values, named by the schema, and where it was found', async ({
  request,
}) => {
  const { results } = await search(request, parentCatalog, [titleContains(`Federation ${run}`)]);

  const alpha = results.find((result) => result.iri === alphaDataset.iri);
  const beta = results.find((result) => result.iri === betaDataset.iri);

  expect(alpha?.values).toEqual([
    { path: TITLE_PATH, name: 'Title', values: [alphaDataset.title] },
  ]);
  // Alpha reaches the parent along two paths but is one result at one FDP.
  expect(alpha?.found_at.map((origin) => origin.base_url)).toEqual([alphaFdp.baseUrl]);
  expect(beta?.found_at.map((origin) => origin.base_url)).toEqual([betaFdp.baseUrl]);
});

test('reports an unreachable source as failed without losing the others', async ({ request }) => {
  // Nothing listens on port 1.
  const unreachable = await registerSource(request, parentCatalog, 'E2E unreachable', {
    baseUrl: 'http://localhost:1',
    kind: 'fdp',
  });
  registered.push({ catalog: parentCatalog, source: unreachable });

  const { results, sources } = await search(request, parentCatalog, [
    titleContains(`Federation ${run} alpha`),
  ]);

  expect(results.map((result) => result.iri)).toEqual([alphaDataset.iri]);
  expect(sources.find(({ label }) => label === 'E2E unreachable')?.status).toBe('failed');
  expect(sources.find(({ label }) => label === 'E2E alpha')?.status).toBe('answered');
});

test('terminates and adds nothing when two catalogs are registered with each other', async ({
  request,
}) => {
  const loop = await registerSource(request, nestedCatalog, 'E2E parent', parentCatalog);
  registered.push({ catalog: nestedCatalog, source: loop });

  const { results, sources } = await search(request, parentCatalog, [
    titleContains(`Federation ${run} beta`),
  ]);

  expect(results.map((result) => result.iri)).toEqual([betaDataset.iri]);
  // The nested catalog didn't ask the parent again: it's on the request's path already.
  const nested = sources.find(({ label }) => label === 'E2E nested');
  expect(nested?.children.find(({ label }) => label === 'E2E parent')?.status).toBe('skipped_loop');
});

test('searches a newly registered source right away', async ({ request }) => {
  const filters = [titleContains(`federation ${run}`)];
  const before = await search(request, parentCatalog, filters);
  expect(before.sources.map(({ label }) => label)).not.toContain('E2E beta direct');

  const direct = await registerSource(request, parentCatalog, 'E2E beta direct', betaFdp);
  registered.push({ catalog: parentCatalog, source: direct });
  const after = await search(request, parentCatalog, filters);

  expect(after.sources.find(({ label }) => label === 'E2E beta direct')?.status).toBe('answered');
});

test('refuses a search that names a field no source declares, saying why', async ({ request }) => {
  const response = await searchRaw(request, parentCatalog, [
    { field_path: 'urn:e2e:no-such-field', operator: 'equals', value: 'x' },
  ]);

  expect(response.status()).toBe(400);
  expect(await response.text()).toContain('urn:e2e:no-such-field');
});

test('refuses an operator the field does not take', async ({ request }) => {
  // Titles are text, so a range makes no sense.
  const response = await searchRaw(request, parentCatalog, [
    { field_path: TITLE_PATH, operator: 'between', value: 'a', value_to: 'b' },
  ]);

  expect(response.status()).toBe(400);
});

test("keeps a user's search behind login but lets a catalog that has this one as a source in", async ({
  request,
}) => {
  const body = { filters: [titleContains(`Federation ${run} beta`)] };

  const asAnonymousUser = await request.post(`${nestedCatalog.baseUrl}/api/search`, { data: body });
  const asAnotherCatalog = await request.post(`${nestedCatalog.baseUrl}/api/federation/search`, {
    data: body,
  });

  expect(asAnonymousUser.status()).toBe(401);
  expect(asAnotherCatalog.ok()).toBe(true);
});

test('offers one merged field for the schemas of an FDP and of the FDPs behind a nested catalog', async ({
  request,
}) => {
  const { fields, sources } = await searchFields(request, parentCatalog);

  // Every fixture schema declares the same dct:title property the same way: one field, not one
  // per schema and source, however many runs' schemas the FDPs hold.
  const title = fields.filter((field) => field.path === TITLE_PATH);
  expect(title).toHaveLength(1);
  expect(title[0].has_datatype_conflict).toBe(false);
  expect(title[0].representative_shape.name).toBe('Title');
  // Who declares it is read down to the FDPs, including those only a nested catalog knows.
  expect(title[0].origins.map((origin) => origin.label)).toEqual(
    expect.arrayContaining(['E2E alpha', 'E2E beta']),
  );
  expect(sources.find(({ label }) => label === 'E2E alpha')?.status).toBe('answered');
});
