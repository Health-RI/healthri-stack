import { expect, test } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .
ex:WayShape a sh:NodeShape ;
    sh:targetClass ex:WayThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`;

test('every page names its tab, and a record or schema names it after itself', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Wayfinding ${suffix}`, SHACL);
  const id = await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> .
<urn:e2e:way:${suffix}> a ex:WayThing ; dct:title "Way record ${suffix}" .`,
  );

  await page.goto('/');
  await expect(page).toHaveTitle('Home · FAIR Data Point');

  await page.goto('/resources');
  await expect(page).toHaveTitle('Catalogue · FAIR Data Point');

  await page.goto('/schemas');
  await expect(page).toHaveTitle('Schemas · FAIR Data Point');

  await page.goto(`/resources/${id}`);
  await expect(page).toHaveTitle(`Way record ${suffix} · FAIR Data Point`);

  await page.goto(`/schemas/${schema.id}`);
  await expect(page).toHaveTitle(`E2E Wayfinding ${suffix} · FAIR Data Point`);

  await page.goto('/nowhere-at-all');
  await expect(page).toHaveTitle('Page not found · FAIR Data Point');
});

test('a keyboard user can skip the header, and the content has somewhere to land', async ({
  page,
}) => {
  await page.goto('/resources');
  await expect(page.getByRole('heading', { name: 'Catalogue' })).toBeVisible();

  // The skip link is the first stop of the Tab key, and invisible until it has focus.
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to the content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();

  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
  // Handled by the app, so the address is untouched.
  await expect(page).toHaveURL(/\/resources$/);
});

test('a record opens with its key facts, saying so when licence and access are missing', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Facts ${suffix}`, SHACL);
  const bare = await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> .
<urn:e2e:facts:bare:${suffix}> a ex:WayThing ; dct:title "Bare ${suffix}" .`,
  );
  const full = await createResource(
    request,
    schema.id,
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> .
<urn:e2e:facts:full:${suffix}> a ex:WayThing ; dct:title "Full ${suffix}" ;
  dct:license <http://creativecommons.org/licenses/by/4.0/> ;
  dct:accessRights <http://publications.europa.eu/resource/authority/access-right/PUBLIC> .`,
  );

  await page.goto(`/resources/${bare}`);
  const bareFacts = page.getByRole('region', { name: 'Key facts' });
  await expect(bareFacts.getByText('Licence')).toBeVisible();
  await expect(bareFacts.getByText('Not stated')).toHaveCount(2);

  await page.goto(`/resources/${full}`);
  const fullFacts = page.getByRole('region', { name: 'Key facts' });
  await expect(fullFacts.getByRole('link', { name: 'Public' })).toBeVisible();
  await expect(fullFacts.getByText('Not stated')).toHaveCount(0);
});
