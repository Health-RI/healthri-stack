import type { APIRequestContext, APIResponse } from '@playwright/test';
import type { components } from '../../src/app/core/api-types';

// Matches playwright.config.mts's topology block - this file plays the same "test harness's own
// config" role as that one, not application code, so the ports and credentials are inlined.
const KEYCLOAK_TOKEN_URL = 'http://localhost:8080/realms/healthri/protocol/openid-connect/token';
const CATALOG_CLIENT_ID = 'federated-catalog-client';
const FDP_CLIENT_ID = 'fair-data-point-client';

// Where each kind of node serves what a catalog sends it, matching the sources form's suggestion.
const ENDPOINT_PATHS = { fdp: '/api/search/sparql', federated_catalog: '/api/federation/search' };
const HTTP_CONFLICT = 409;

export interface Node {
  /** The node's `PUBLIC_BASE_URL`, as it appears in `dct:source` and in a source row. */
  baseUrl: string;
  /** What a catalog registering this node as a source records it as. */
  kind: Source['kind'];
}

export const parentCatalog: Node = { baseUrl: 'http://localhost:8082', kind: 'federated_catalog' };
export const nestedCatalog: Node = { baseUrl: 'http://localhost:8093', kind: 'federated_catalog' };
export const alphaFdp: Node = { baseUrl: 'http://localhost:8091', kind: 'fdp' };
export const betaFdp: Node = { baseUrl: 'http://localhost:8092', kind: 'fdp' };

export type SearchResponse = components['schemas']['SearchResponse'];
export type SourceStatus = components['schemas']['SourceStatus'];
export type Source = components['schemas']['FdpSource'];
export type SearchFieldsResponse = components['schemas']['SearchFieldsResponse'];
export type SearchRequest = components['schemas']['SearchRequest'];
export type Filter = components['schemas']['Filter'];
export type SearchResult = components['schemas']['SearchResult'];
export type SourceReport = components['schemas']['SourceReport'];

async function fetchToken(
  request: APIRequestContext,
  clientId: string,
  username: string,
): Promise<string> {
  // The seeded realm users' passwords are their usernames (tools/docker/keycloak).
  const response = await request.post(KEYCLOAK_TOKEN_URL, {
    form: { grant_type: 'password', client_id: clientId, username, password: username },
  });
  const body = (await response.json()) as { access_token: string };
  return body.access_token;
}

async function bearer(
  request: APIRequestContext,
  clientId: string,
  username: string,
): Promise<{ Authorization: string }> {
  return { Authorization: `Bearer ${await fetchToken(request, clientId, username)}` };
}

const dcatDatasetShape = (shapeIri: string): string => `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .

<${shapeIri}> a sh:NodeShape ;
    sh:targetClass dcat:Dataset ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] .
`;

const datasetTurtle = (datasetIri: string, title: string): string => `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .

<${datasetIri}> a dcat:Dataset ; dct:title "${title}" .
`;

/**
 * Publishes one `dcat:Dataset` on the given FAIR Data Point, through its real API: a throwaway
 * schema with a `dcat:Dataset` target, released, then a conforming resource. The catalog knows no
 * vocabulary, but its current search still looks for DCAT datasets (until structured search
 * replaces it), so that is what the fixtures are.
 */
export async function publishDataset(
  request: APIRequestContext,
  fdp: Node,
  datasetIri: string,
  title: string,
): Promise<void> {
  const api = `${fdp.baseUrl}/api`;
  const headers = await bearer(request, FDP_CLIENT_ID, 'testuser');

  const schema = await request.post(`${api}/metadata-schemas`, {
    headers,
    data: {
      label: `E2E federation schema ${datasetIri}`,
      shacl_document: dcatDatasetShape(`${datasetIri}#shape`),
      abstract_schema: false,
      extend_schema_ids: [],
    },
  });
  const { id: schemaId } = (await schema.json()) as { id: string };
  await request.post(`${api}/metadata-schemas/${schemaId}/versions`, {
    headers,
    data: { version: '1.0.0' },
  });
  const resource = await request.post(`${api}/resources?schema_ids=${schemaId}`, {
    headers: { ...headers, 'Content-Type': 'text/turtle' },
    data: datasetTurtle(datasetIri, title),
  });
  if (!resource.ok()) {
    throw new Error(`publishing ${datasetIri} on ${fdp.baseUrl} failed: ${resource.status()}`);
  }
}

/** Every source registered with `catalog`, as an admin. */
export async function listSources(request: APIRequestContext, catalog: Node): Promise<Source[]> {
  const response = await request.get(`${catalog.baseUrl}/api/sources`, {
    headers: await bearer(request, CATALOG_CLIENT_ID, 'adminuser'),
  });
  return (await response.json()) as Source[];
}

/**
 * Registers `source` with `catalog` as an admin, and returns the created row. A node registered
 * by an earlier run that didn't get to clean up (a source's base URL is unique) is returned as
 * it is, instead of failing this run.
 */
export async function registerSource(
  request: APIRequestContext,
  catalog: Node,
  label: string,
  source: Node,
): Promise<Source> {
  const response = await request.post(`${catalog.baseUrl}/api/sources`, {
    headers: await bearer(request, CATALOG_CLIENT_ID, 'adminuser'),
    data: {
      label,
      kind: source.kind,
      base_url: source.baseUrl,
      endpoint_url: `${source.baseUrl}${ENDPOINT_PATHS[source.kind]}`,
      active: true,
    },
  });
  if (response.status() === HTTP_CONFLICT) {
    const existing = (await listSources(request, catalog)).find(
      (row) => row.base_url === source.baseUrl,
    );
    if (existing) {
      return existing;
    }
  }
  if (!response.ok()) {
    throw new Error(`registering ${label} with ${catalog.baseUrl} failed: ${response.status()}`);
  }
  return (await response.json()) as Source;
}

export async function removeSource(
  request: APIRequestContext,
  catalog: Node,
  source: Source,
): Promise<void> {
  await request.delete(`${catalog.baseUrl}/api/sources/${source.id}`, {
    headers: await bearer(request, CATALOG_CLIENT_ID, 'adminuser'),
  });
}

export const TITLE_PATH = 'http://purl.org/dc/terms/title';

/** A filter on the title field, which every fixture schema declares. */
export const titleContains = (text: string): Filter => ({
  field_path: TITLE_PATH,
  operator: 'contains',
  value: text,
});

/** Sends a structured search to `catalog` as the seeded (non-admin) testuser, whatever it answers. */
export async function searchRaw(
  request: APIRequestContext,
  catalog: Node,
  filters: Filter[],
): Promise<APIResponse> {
  return request.post(`${catalog.baseUrl}/api/search`, {
    headers: await bearer(request, CATALOG_CLIENT_ID, 'testuser'),
    data: { filters } satisfies SearchRequest,
  });
}

/** Runs a federated search on `catalog` as the seeded (non-admin) testuser. */
export async function search(
  request: APIRequestContext,
  catalog: Node,
  filters: Filter[],
): Promise<SearchResponse> {
  const response = await searchRaw(request, catalog, filters);
  if (!response.ok()) {
    throw new Error(`search on ${catalog.baseUrl} failed: ${response.status()}`);
  }
  return (await response.json()) as SearchResponse;
}

/** What can be filtered on across the sources of `catalog`, merged by the catalog. */
export async function searchFields(
  request: APIRequestContext,
  catalog: Node,
): Promise<SearchFieldsResponse> {
  const response = await request.get(`${catalog.baseUrl}/api/search/fields`, {
    headers: await bearer(request, CATALOG_CLIENT_ID, 'testuser'),
  });
  if (!response.ok()) {
    throw new Error(`fetching fields from ${catalog.baseUrl} failed: ${response.status()}`);
  }
  return (await response.json()) as SearchFieldsResponse;
}
