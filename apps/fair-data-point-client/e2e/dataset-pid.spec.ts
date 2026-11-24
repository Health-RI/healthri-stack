import { test, expect } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';
import { openRdfTab } from './support/resource-page';

const PID_FIELD = 'Persistent identifier';
const DOI_ORIGIN = 'https://doi.org/';
const ARK_ORIGIN = 'https://n2t.net/';
const ASSIGNED_SCHEME = 'urn:uuid:';

/** A dataset schema asking only for a title, with an optional `dct:identifier`. */
const datasetShaclFor = (subject: string): string => `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .

<${subject}> a sh:NodeShape ;
    sh:targetClass dcat:Dataset ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ;
    sh:property [ sh:path dct:identifier ; sh:name "Identifier" ] .
`;

async function datasetSchema(
  request: Parameters<typeof createReleasedSchema>[0],
  suffix: number,
): Promise<string> {
  const schema = await createReleasedSchema(
    request,
    `E2E Dataset Schema ${suffix}`,
    datasetShaclFor(`urn:e2e:dataset-schema:${suffix}`),
  );
  return `/schemas/${schema.id}/resources/create`;
}

test('registers a dataset under its existing DOI, whichever way it is written', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const doi = `10.5281/e2e.${suffix}`;
  const createPath = await datasetSchema(request, suffix);

  await page.goto(createPath);
  await page.getByLabel('Title').fill(`E2E DOI dataset ${suffix}`);
  // The link form is accepted and reduced to the one canonical address.
  await page.getByLabel(PID_FIELD).fill(`http://dx.doi.org/${doi}`);
  await expect(
    page.getByText(`Recognised as DOI. This record will be registered as ${DOI_ORIGIN}${doi}`),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create resource' }).click();

  await expect(page).toHaveURL(new RegExp('/resources/[0-9a-f-]+$'));
  // The identifier is the first key fact on the record, labelled with its scheme, and a link.
  await expect(page.getByRole('link', { name: doi })).toHaveAttribute(
    'href',
    `${DOI_ORIGIN}${doi}`,
  );
  // It is the record's subject, and is also written as the identifier.
  await openRdfTab(page);
  await expect(page.locator('pre')).toContainText(`<${DOI_ORIGIN}${doi}>`);
  await expect(page.locator('pre')).toContainText(`"${doi}"`);
});

test('registers a dataset under an ARK', async ({ page, request }) => {
  const suffix = Date.now();
  const ark = `ark:/12345/e2e${suffix}`;
  const createPath = await datasetSchema(request, suffix);

  await page.goto(createPath);
  await page.getByLabel('Title').fill(`E2E ARK dataset ${suffix}`);
  await page.getByLabel(PID_FIELD).fill(ark);
  await expect(page.getByText('Recognised as ARK.')).toBeVisible();
  await page.getByRole('button', { name: 'Create resource' }).click();

  await expect(page).toHaveURL(new RegExp('/resources/[0-9a-f-]+$'));
  await expect(page.getByRole('link', { name: ark })).toHaveAttribute(
    'href',
    `${ARK_ORIGIN}${ark}`,
  );
  await openRdfTab(page);
  await expect(page.locator('pre')).toContainText(`<${ARK_ORIGIN}${ark}>`);
});

test('says which identifiers are supported, and does not save, when the input is none', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const createPath = await datasetSchema(request, suffix);

  await page.goto(createPath);
  await page.getByLabel('Title').fill(`E2E bad identifier ${suffix}`);
  await page.getByLabel(PID_FIELD).fill('zenodo 7654321');
  await expect(page.getByText('This does not look like a persistent identifier')).toBeVisible();
  await expect(page.getByText('URN:NBN (urn:nbn:nl:ui:13-abc-123)')).toBeVisible();
  await page.getByRole('button', { name: 'Create resource' }).click();

  await expect(page).toHaveURL(createPath);
  await expect(page.getByLabel(PID_FIELD)).toBeFocused();
});

test('gives a dataset without an identifier an address of its own, as before', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const createPath = await datasetSchema(request, suffix);

  await page.goto(createPath);
  await page.getByLabel('Title').fill(`E2E no identifier ${suffix}`);
  await page.getByRole('button', { name: 'Create resource' }).click();

  await expect(page).toHaveURL(new RegExp('/resources/[0-9a-f-]+$'));
  await openRdfTab(page);
  await expect(page.locator('pre')).toContainText(`<${ASSIGNED_SCHEME}`);
  await expect(page.locator('pre')).not.toContainText(DOI_ORIGIN);
});

test('refuses a second record under an identifier another record already holds', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const doi = `10.5281/e2e.dup.${suffix}`;
  const createPath = await datasetSchema(request, suffix);

  await page.goto(createPath);
  await page.getByLabel('Title').fill(`E2E first ${suffix}`);
  await page.getByLabel(PID_FIELD).fill(doi);
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page).toHaveURL(new RegExp('/resources/[0-9a-f-]+$'));

  // The same DOI, written differently, is the same dataset.
  await page.goto(createPath);
  await page.getByLabel('Title').fill(`E2E second ${suffix}`);
  await page.getByLabel(PID_FIELD).fill(`DOI:${doi.toUpperCase()}`);
  await page.getByRole('button', { name: 'Create resource' }).click();

  await expect(page.getByRole('alert')).toContainText(
    `Another published record, "E2E first ${suffix}", already describes ${DOI_ORIGIN}${doi}`,
  );
  await expect(page).toHaveURL(createPath);
});
