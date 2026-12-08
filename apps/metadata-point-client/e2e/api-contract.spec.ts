import { expect, test } from '@playwright/test';
import { callApi, createUnlinkedResource } from './support/api-client';

const JSON_TYPE = 'application/json';
/** What Chrome sends from `fetch()` when a page sets no `Accept` of its own. */
const BROWSER_DEFAULT_ACCEPT = 'application/json, text/plain, */*';

/**
 * Far more rows than the server answers (`SPARQL_MAX_RESULTS`, 10000, in playwright.config.mts):
 * 30 values three times over is 27000 rows. They come from `VALUES`, not from the store, so the
 * query is over the limit however few triples a freshly started server holds; a cross product of
 * the store's own triples is only over it once the store is big enough.
 */
const VALUES_PER_VARIABLE = 30;
const values = Array.from({ length: VALUES_PER_VARIABLE }, (_, index) => String(index)).join(' ');
const OVER_THE_LIMIT = encodeURIComponent(
  `SELECT * WHERE { VALUES ?a { ${values} } VALUES ?b { ${values} } VALUES ?c { ${values} } }`,
);

const errorOf = (text: string): unknown => (JSON.parse(text) as { error?: unknown }).error;

test.describe('the API answers every refusal in the same JSON shape', () => {
  test('a query that does not parse', async ({ request }) => {
    const response = await callApi(request, '/resources?page=abc');
    expect(response.status).toBe(400);
    expect(response.contentType).toContain(JSON_TYPE);
    expect(errorOf(response.text)).toEqual(expect.any(String));
  });

  test('a path that does not parse', async ({ request }) => {
    const response = await callApi(request, '/resources/not-a-uuid');
    expect(response.status).toBe(400);
    expect(response.contentType).toContain(JSON_TYPE);
    expect(errorOf(response.text)).toEqual(expect.any(String));
  });

  test('a route that does not exist', async ({ request }) => {
    const response = await callApi(request, '/nothing-here');
    expect(response.status).toBe(404);
    expect(response.contentType).toContain(JSON_TYPE);
    expect(errorOf(response.text)).toBe('not found');
  });

  test('a request with no token, to a route that needs one', async ({ request }) => {
    // Reading published records needs no token; who is signed in does.
    const response = await callApi(request, '/me', { authenticated: false });
    expect(response.status).toBe(401);
    expect(response.contentType).toContain(JSON_TYPE);
    expect(errorOf(response.text)).toEqual(expect.any(String));
  });
});

test.describe('the API gives the format that was asked for, or says it cannot', () => {
  test('a resource: JSON by default, RDF on request, 406 for anything else', async ({
    request,
  }) => {
    const id = await createUnlinkedResource(
      request,
      '@prefix dct: <http://purl.org/dc/terms/> . <urn:e2e:negotiate> dct:title "Negotiated" .',
    );

    const byDefault = await callApi(request, `/resources/${id}`);
    expect(byDefault.status).toBe(200);
    expect(byDefault.contentType).toContain(JSON_TYPE);

    const fromABrowser = await callApi(request, `/resources/${id}`, {
      accept: BROWSER_DEFAULT_ACCEPT,
    });
    expect(fromABrowser.contentType).toContain(JSON_TYPE);

    const turtle = await callApi(request, `/resources/${id}`, { accept: 'text/turtle' });
    expect(turtle.status).toBe(200);
    expect(turtle.contentType).toContain('text/turtle');

    for (const accept of ['text/html', 'application/xml', 'application/json;q=0']) {
      const refused = await callApi(request, `/resources/${id}`, { accept });
      expect(refused.status, accept).toBe(406);
      expect(refused.contentType, accept).toContain(JSON_TYPE);
      expect(errorOf(refused.text), accept).toEqual(expect.stringContaining('text/turtle'));
    }
  });

  test('the SPARQL endpoint likewise, with no token needed', async ({ request }) => {
    const query = encodeURIComponent('SELECT ?s WHERE { ?s ?p ?o } LIMIT 1');
    const sparql = (accept: string) =>
      callApi(request, `/search/sparql?query=${query}`, { accept, authenticated: false });

    expect((await sparql('text/csv')).contentType).toContain('text/csv');
    // A browser's default must give JSON, not CSV through the `text/plain` alias.
    const fromABrowser = await sparql(BROWSER_DEFAULT_ACCEPT);
    expect(fromABrowser.contentType).toContain('application/sparql-results+json');

    for (const accept of ['text/html', 'text/plain', 'text/turtle']) {
      const refused = await sparql(accept);
      expect(refused.status, accept).toBe(406);
      expect(refused.contentType, accept).toContain(JSON_TYPE);
    }
  });
});

test('the SPARQL endpoint refuses an answer bigger than the server allows', async ({ request }) => {
  const response = await callApi(request, `/search/sparql?query=${OVER_THE_LIMIT}`, {
    authenticated: false,
  });

  expect(response.status).toBe(400);
  expect(response.contentType).toContain(JSON_TYPE);
  expect(errorOf(response.text)).toEqual(expect.stringContaining('LIMIT'));
});

test('the API serves its own description, saying what needs a token', async ({ request }) => {
  const response = await callApi(request, '/openapi.json', { authenticated: false });

  expect(response.status).toBe(200);
  const document = JSON.parse(response.text) as {
    paths: Record<string, Record<string, { security?: unknown[] }>>;
    components: { securitySchemes: Record<string, { scheme: string }> };
    security: unknown[];
  };
  expect(document.components.securitySchemes['bearerAuth']?.scheme).toBe('bearer');
  // Protected unless an operation says otherwise; the SPARQL endpoint and the health check do.
  expect(document.security).toEqual([{ bearerAuth: [] }]);
  expect(Object.keys(document.paths)).toContain('/api/search/sparql');
  expect(document.paths['/api/search/sparql']?.['get']?.security).toEqual([{}]);
  expect(document.paths['/health']?.['get']?.security).toEqual([{}]);
});

test.describe('the front page is readable without signing in', () => {
  test('the Metadata Point describes itself', async ({ request }) => {
    const response = await callApi(request, '/about', { authenticated: false });
    expect(response.status).toBe(200);
    expect(response.contentType).toContain(JSON_TYPE);
    const about = JSON.parse(response.text) as Record<string, unknown>;
    expect(Object.keys(about).sort()).toEqual(['description', 'publisher', 'title']);
    expect(about['title']).toEqual(expect.any(String));
  });

  test('the counts are aggregates only', async ({ request }) => {
    const response = await callApi(request, '/summary', { authenticated: false });
    expect(response.status).toBe(200);
    const summary = JSON.parse(response.text) as {
      resource_types: { iri: string; count: number }[];
      schema_count: number;
    };
    expect(Object.keys(summary).sort()).toEqual(['resource_types', 'schema_count']);
    expect(summary.schema_count).toEqual(expect.any(Number));
    // The most common types only, however many are in use.
    expect(summary.resource_types.length).toBeLessThanOrEqual(12);
    for (const type of summary.resource_types) {
      expect(Object.keys(type).sort()).toEqual(['count', 'iri']);
    }
  });
});
