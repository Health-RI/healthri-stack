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
  searchSchemas,
  type Node,
  type Source,
} from './support/federation-api';

/**
 * Federated search over the topology in playwright.config.mts: the parent catalog (the client's
 * own API) has the alpha FDP and a nested catalog as sources, and the nested catalog has alpha
 * and beta. So alpha's dataset reaches the parent along two paths, and beta's only through the
 * nested catalog. There's no search UI yet, so these specs drive the catalog's API directly; the
 * UI's own specs build on this topology.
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
  const { results, sources } = await search(request, parentCatalog, `Federation ${run}`);

  expect(results.map((result) => result.title).sort()).toEqual([
    alphaDataset.title,
    betaDataset.title,
  ]);
  expect(sources.map(({ label, status }) => [label, status])).toEqual([
    ['E2E alpha', 'answered'],
    ['E2E nested', 'answered'],
  ]);
});

test('merges a dataset reached along two paths into one result', async ({ request }) => {
  const { results } = await search(request, parentCatalog, `Federation ${run}`);

  const alpha = results.find((result) => result.id === alphaDataset.iri);
  const beta = results.find((result) => result.id === betaDataset.iri);

  expect(alpha?.sources).toEqual([alphaFdp.baseUrl, nestedCatalog.baseUrl]);
  expect(beta?.sources).toEqual([nestedCatalog.baseUrl]);
});

test('reports an unreachable source as failed without losing the others', async ({ request }) => {
  // Nothing listens on port 1.
  const unreachable = await registerSource(request, parentCatalog, 'E2E unreachable', {
    baseUrl: 'http://localhost:1',
    kind: 'fdp',
  });
  registered.push({ catalog: parentCatalog, source: unreachable });

  const { results, sources } = await search(request, parentCatalog, `Federation ${run} alpha`);

  expect(results.map((result) => result.id)).toEqual([alphaDataset.iri]);
  expect(sources.find(({ label }) => label === 'E2E unreachable')?.status).toBe('failed');
  expect(sources.find(({ label }) => label === 'E2E alpha')?.status).toBe('answered');
});

test('terminates and adds nothing when two catalogs are registered with each other', async ({
  request,
}) => {
  const loop = await registerSource(request, nestedCatalog, 'E2E parent', parentCatalog);
  registered.push({ catalog: nestedCatalog, source: loop });

  const { results } = await search(request, parentCatalog, `Federation ${run} beta`);

  expect(results.map((result) => result.id)).toEqual([betaDataset.iri]);
  expect(results[0]?.sources).toEqual([nestedCatalog.baseUrl]);
});

test('searches a newly registered source right away, not after the cache expires', async ({
  request,
}) => {
  const text = `federation ${run}`;
  const before = await search(request, parentCatalog, text);
  expect(before.sources.map(({ label }) => label)).not.toContain('E2E beta direct');

  const direct = await registerSource(request, parentCatalog, 'E2E beta direct', betaFdp);
  registered.push({ catalog: parentCatalog, source: direct });
  const after = await search(request, parentCatalog, text);

  expect(after.sources.find(({ label }) => label === 'E2E beta direct')?.status).toBe('answered');
});

test('offers the schemas of an FDP and of the FDPs behind a nested catalog', async ({
  request,
}) => {
  const { schemas } = await searchSchemas(request, parentCatalog);

  const documentOf = (label: string): string =>
    schemas.find((entry) => entry.label === label)?.shacl_document ?? '';
  const alphaShape = `${alphaDataset.iri}#shape`;
  const betaShape = `${betaDataset.iri}#shape`;

  // The FDP answers for itself; the nested catalog answers for the FDPs it federates.
  expect(documentOf('E2E alpha')).toContain(alphaShape);
  expect(documentOf('E2E alpha')).not.toContain(betaShape);
  expect(documentOf('E2E nested')).toContain(alphaShape);
  expect(documentOf('E2E nested')).toContain(betaShape);
  expect(schemas.find((entry) => entry.label === 'E2E nested')?.target_classes).toContain(
    'http://www.w3.org/ns/dcat#Dataset',
  );
});
