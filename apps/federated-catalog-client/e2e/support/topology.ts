import type { APIRequestContext } from '@playwright/test';
import {
  alphaFdp,
  betaFdp,
  nestedCatalog,
  parentCatalog,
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

export interface Dataset {
  iri: string;
  title: string;
}

/**
 * The federation the specs search, as in playwright.config.mts: one dataset on each of two FAIR
 * Data Points, the parent catalog connected to alpha and to a nested catalog, and the nested
 * catalog connected to alpha and beta. `run` makes the datasets unique to this run, since the FDPs'
 * and catalogs' databases persist across runs.
 */
export async function arrangeFederation(
  request: APIRequestContext,
  run: number,
): Promise<{ alphaDataset: Dataset; betaDataset: Dataset; registered: Registered[] }> {
  const alphaDataset = { iri: `urn:e2e:federation:${run}:alpha`, title: `Federation ${run} alpha` };
  const betaDataset = { iri: `urn:e2e:federation:${run}:beta`, title: `Federation ${run} beta` };
  await publishDataset(request, alphaFdp, alphaDataset.iri, alphaDataset.title);
  await publishDataset(request, betaFdp, betaDataset.iri, betaDataset.title);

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
