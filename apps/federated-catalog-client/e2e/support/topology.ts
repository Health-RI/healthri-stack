import type { APIRequestContext } from '@playwright/test';
import {
  alphaFdp,
  betaFdp,
  nestedCatalog,
  parentCatalog,
  type DatasetFacts,
  publishDataset,
  registerSource,
  removeSource,
  type Node,
  type Source,
} from './federation-api';

/** A source registered with a catalog, so it can be removed again. */
export interface Registered {
  catalog: Node;
  source: Source;
}

export interface Dataset extends DatasetFacts {
  iri: string;
  title: string;
}

/**
 * The federation the specs search, as in playwright.config.mts: one dataset on each of two FAIR
 * Data Points, the parent catalog connected to alpha and to a nested catalog, and the nested
 * catalog connected to alpha and beta. `run` makes the datasets (and their themes) unique to this
 * run, since the FDPs' and catalogs' databases persist across runs. Their release dates and record
 * counts differ, so a range can tell them apart.
 */
export async function arrangeFederation(
  request: APIRequestContext,
  run: number,
): Promise<{ alphaDataset: Dataset; betaDataset: Dataset; registered: Registered[] }> {
  const alphaDataset: Dataset = {
    iri: `urn:e2e:federation:${run}:alpha`,
    title: `Federation ${run} alpha`,
    theme: `urn:e2e:theme:${run}:health`,
    issued: '2024-03-01',
    records: 120,
  };
  const betaDataset: Dataset = {
    iri: `urn:e2e:federation:${run}:beta`,
    title: `Federation ${run} beta`,
    theme: `urn:e2e:theme:${run}:genetics`,
    issued: '2022-06-01',
    records: 72359,
  };
  for (const [fdp, dataset] of [
    [alphaFdp, alphaDataset],
    [betaFdp, betaDataset],
  ] as const) {
    await publishDataset(request, fdp, dataset.iri, dataset.title, dataset);
  }

  const connections: [Node, string, Node][] = [
    [nestedCatalog, 'E2E alpha', alphaFdp],
    [nestedCatalog, 'E2E beta', betaFdp],
    [parentCatalog, 'E2E alpha', alphaFdp],
    [parentCatalog, 'E2E nested', nestedCatalog],
  ];
  const registered: Registered[] = [];
  for (const [catalog, label, node] of connections) {
    registered.push({ catalog, source: await registerSource(request, catalog, label, node) });
  }
  return { alphaDataset, betaDataset, registered };
}

/** Removes what a spec registered, so dev catalogs aren't left pointing at e2e-only instances. */
export async function tearDownFederation(
  request: APIRequestContext,
  registered: readonly Registered[],
): Promise<void> {
  for (const { catalog, source } of registered) {
    await removeSource(request, catalog, source);
  }
}
