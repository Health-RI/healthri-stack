import { test, expect, type Page } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';

// A subject IRI unique to this test run, not reused from schemas.spec.ts/resources.spec.ts's
// SHACL templates (which all use the same fixed `ex:Shape` subject) - queries below need to be
// certain which triples are theirs, since the triple store's default graph is the union of
// every named graph, including whatever earlier test runs created.
const shaclFor = (subject: string): string => `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

<${subject}> a sh:NodeShape ;
    sh:targetClass ex:SearchThing ;
    sh:property [
        sh:path dct:title ;
        sh:name "Title" ;
        sh:minCount 1 ;
    ] .
`;

async function fillQuery(page: Page, sparql: string): Promise<void> {
  // The plaintext editor lives under the "Advanced" tab - "Builder" is the default view.
  await page.getByRole('button', { name: 'Advanced' }).click();
  await page.getByRole('textbox').fill(sparql);
  await page.getByRole('button', { name: 'Run query' }).click();
}

test('runs a SELECT query and renders results as a table', async ({ page, request }) => {
  const subject = `urn:e2e:search:${Date.now()}`;
  await createReleasedSchema(request, `E2E Search Schema ${Date.now()}`, shaclFor(subject));

  await page.goto('/search');
  await fillQuery(page, `SELECT * WHERE { <${subject}> ?p ?o }`);

  await expect(page.getByRole('cell', { name: 'urn:e2e:SearchThing' })).toBeVisible();
  await expect(
    page.getByRole('cell', { name: 'http://www.w3.org/ns/shacl#targetClass' }),
  ).toBeVisible();
});

test('shows "No results." for a SELECT query that matches nothing', async ({ page }) => {
  await page.goto('/search');
  await fillQuery(page, 'SELECT * WHERE { <urn:e2e:search:does-not-exist> ?p ?o }');

  await expect(page.getByText('No results.')).toBeVisible();
});

test('runs an ASK query and renders its boolean result', async ({ page, request }) => {
  const subject = `urn:e2e:search:${Date.now()}`;
  await createReleasedSchema(request, `E2E Search Schema ${Date.now()}`, shaclFor(subject));

  await page.goto('/search');
  await fillQuery(page, `ASK { <${subject}> a <http://www.w3.org/ns/shacl#NodeShape> }`);

  await expect(page.getByText('Result: true')).toBeVisible();
});

test('falls back to raw text for a CONSTRUCT query', async ({ page, request }) => {
  const subject = `urn:e2e:search:${Date.now()}`;
  await createReleasedSchema(request, `E2E Search Schema ${Date.now()}`, shaclFor(subject));

  await page.goto('/search');
  await fillQuery(page, `CONSTRUCT { <${subject}> ?p ?o } WHERE { <${subject}> ?p ?o }`);

  // Scoped to the raw-results `<pre>` specifically - the Advanced tab also has a collapsible
  // "builder-generated query preview" `<pre>` alongside it (see `search-page.html`).
  await expect(page.locator('pre.search-page__raw')).toContainText(subject);
});
