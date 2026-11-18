import { test, expect } from '@playwright/test';
import { createUnlinkedResource, tryCreateResource } from './support/api-client';

/** A dataset record's Turtle: `subject` is the dataset's own web address, the record's identity. */
function datasetTurtle(subject: string, title: string): string {
  return `@prefix dct: <http://purl.org/dc/terms/> . @prefix dcat: <http://www.w3.org/ns/dcat#> .
<${subject}> a dcat:Dataset ; dct:title "${title}" .`;
}

// Two published records for one dataset are two answers to "what is this dataset?" that can
// disagree, and a federation merging records by IRI would blend them; the persona review found
// exactly that in the seed data. A second record for an IRI already described is refused.
test('refuses a second published record for a dataset another record already describes', async ({
  request,
}) => {
  const suffix = Date.now();
  const subject = `https://data.e2e.example/datasets/cohort-${suffix}`;
  await createUnlinkedResource(request, datasetTurtle(subject, `E2E Cohort ${suffix}`));

  const second = await tryCreateResource(
    request,
    datasetTurtle(subject, `E2E Cohort copy ${suffix}`),
  );

  expect(second.status).toBe(409);
  expect(second.error).toContain(`"E2E Cohort ${suffix}"`);
  expect(second.error).toContain(subject);

  // A record of a different dataset is not affected.
  const other = await tryCreateResource(
    request,
    datasetTurtle(`${subject}-other`, `E2E Other cohort ${suffix}`),
  );
  expect(other.status).toBe(201);
});

test('the form says which record already describes the dataset', async ({ page, request }) => {
  const suffix = Date.now();
  const subject = `https://data.e2e.example/datasets/registry-${suffix}`;
  await createUnlinkedResource(request, datasetTurtle(subject, `E2E Registry ${suffix}`));

  await page.goto('/resources/create');
  await page.getByLabel('Raw Turtle').fill(datasetTurtle(subject, `E2E Registry again ${suffix}`));
  await page.getByRole('button', { name: 'Create resource' }).click();

  await expect(page.getByRole('alert')).toContainText(
    `Another published record, "E2E Registry ${suffix}", already describes ${subject}`,
  );
  await expect(page).toHaveURL(/\/resources\/create$/);
});
