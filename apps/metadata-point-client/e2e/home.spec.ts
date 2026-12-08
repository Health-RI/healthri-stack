import { type APIRequestContext, expect, test } from '@playwright/test';
import { callApi, createReleasedSchema, createResource } from './support/api-client';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

ex:HomeShape a sh:NodeShape ;
    sh:targetClass ex:HomeThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`;

const PREFIXES = '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ';

/**
 * What the running server says about itself. The page must show exactly this; reading it, rather
 * than spelling it out, keeps the spec true for a server that was already running with its own
 * configuration (`reuseExistingServer`) as well as for the one Playwright starts.
 */
async function aboutTheServer(request: APIRequestContext): Promise<About> {
  const response = await callApi(request, '/about', { authenticated: false });
  return JSON.parse(response.text) as About;
}

interface About {
  title: string;
  description: string;
  publisher: string;
}

test.describe('a visitor who is not signed in', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('sees what the FAIR Data Point is and how to reach it by machine, without logging in', async ({
    page,
    request,
  }) => {
    const about = await aboutTheServer(request);
    await page.goto('/');

    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { level: 1, name: about.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'About this FAIR Data Point' })).toBeVisible();
    await expect(page.getByText(about.publisher, { exact: true })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Log in' }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'For developers' })).toBeVisible();
    await expect(page.getByLabel('Example: list the first ten dataset titles')).toContainText(
      '/api/search/sparql',
    );
  });

  test('can follow the developer links to public answers', async ({ page, request }) => {
    await page.goto('/');

    for (const name of ['SPARQL endpoint', 'API documentation (OpenAPI)']) {
      const href = await page.getByRole('link', { name }).getAttribute('href');
      expect(href).not.toBeNull();
      // The SPARQL endpoint needs a query; asking it for none is a 400, but never a 401.
      const response = await request.get(href ?? '');
      expect(response.status()).not.toBe(401);
    }
  });

  test('searches the catalogue from the front page without logging in', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('searchbox', { name: 'Search the catalogue' }).fill('anything');
    await page.getByRole('button', { name: 'Search' }).click();

    await expect(page).toHaveURL(/\/resources\?q=anything/);
    await expect(page.getByRole('heading', { level: 1, name: 'Catalogue' })).toBeVisible();
  });
});

test('a signed-in person searches the catalogue and follows a type from the front page', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Home ${suffix}`, SHACL);
  const title = `Home record ${suffix}`;
  await createResource(
    request,
    schema.id,
    `${PREFIXES}<urn:e2e:home:${suffix}> a ex:HomeThing ; dct:title "${title}" .`,
  );

  const about = await aboutTheServer(request);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: about.title })).toBeVisible();

  await expect(page.getByRole('link', { name: 'New record' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Your records' })).toBeVisible();
  // The seeded test user is a schema curator.
  await expect(page.getByRole('link', { name: 'New schema' })).toBeVisible();

  await page.getByRole('searchbox', { name: 'Search the catalogue' }).fill(title);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === title);
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  // Only the commonest types are offered, so which ones depends on what else is published:
  // follow the first and see that the catalogue is narrowed to it.
  await page.goto('/');
  const firstType = page.getByRole('list', { name: 'Browse by type' }).getByRole('link').first();
  await firstType.click();
  await expect(page).toHaveURL((url) => url.searchParams.get('type') !== null);
  await expect(page.getByRole('heading', { name: 'Catalogue' })).toBeVisible();
});

test('the front page is readable in a dark colour scheme', async ({ page, request }) => {
  const about = await aboutTheServer(request);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: about.title })).toBeVisible();
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).not.toBe('rgb(255, 255, 255)');
});
