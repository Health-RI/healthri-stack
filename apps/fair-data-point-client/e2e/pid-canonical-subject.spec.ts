import { test, expect } from '@playwright/test';
import { createUnlinkedResource, tryCreateResource } from './support/api-client';

const DOI_ORIGIN = 'https://doi.org/';

/** A dataset record's Turtle: `subject` is the dataset's own address, the record's identity. */
const datasetTurtle = (subject: string, title: string): string =>
  `@prefix dct: <http://purl.org/dc/terms/> . @prefix dcat: <http://www.w3.org/ns/dcat#> .
<${subject}> a dcat:Dataset ; dct:title "${title}" .`;

// The editor writes one form, but records also arrive as raw Turtle and through the API, where
// nothing has tidied the identifier: the server must treat two writings as one dataset itself.
test('the server refuses a second record for one DOI written another way', async ({ request }) => {
  const suffix = Date.now();
  const doi = `10.5281/e2e.api.${suffix}`;
  await createUnlinkedResource(
    request,
    datasetTurtle(`${DOI_ORIGIN}${doi}`, `E2E API first ${suffix}`),
  );

  const second = await tryCreateResource(
    request,
    datasetTurtle(`http://dx.doi.org/${doi.toUpperCase()}`, `E2E API second ${suffix}`),
  );

  expect(second.status).toBe(409);
  expect(second.error).toContain(`"E2E API first ${suffix}"`);
  expect(second.error).toContain(`${DOI_ORIGIN}${doi}`);
});
