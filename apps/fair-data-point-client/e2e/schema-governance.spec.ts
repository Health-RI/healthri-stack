import { expect, test } from '@playwright/test';
import { PLAIN_USER, callApi, createReleasedSchema, sendAs } from './support/api-client';

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .
ex:GovernedShape a sh:NodeShape ;
    sh:targetClass ex:GovernedThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`;

const DRAFT = {
  label: 'Governed',
  shacl_document: SHACL,
  abstract_schema: false,
  extend_schema_ids: [],
};

const errorOf = (text: string): unknown => (JSON.parse(text) as { error?: unknown }).error;

test('only a schema curator or an admin changes schemas; anyone signed in reads them', async ({
  request,
}) => {
  const schema = await createReleasedSchema(request, `E2E Governed ${Date.now()}`, SHACL);

  // Reading is open to a user with no roles.
  const read = await callApi(request, `/metadata-schemas/${schema.id}`);
  expect(read.status).toBe(200);

  // Every way of changing a schema is refused for them, in the API's one error shape.
  const refused = [
    await sendAs(request, 'POST', '/metadata-schemas', { as: PLAIN_USER, json: DRAFT }),
    await sendAs(request, 'POST', `/metadata-schemas/${schema.id}/draft`, {
      as: PLAIN_USER,
      json: DRAFT,
    }),
    await sendAs(request, 'PUT', `/metadata-schemas/${schema.id}/draft`, {
      as: PLAIN_USER,
      json: DRAFT,
    }),
    await sendAs(request, 'DELETE', `/metadata-schemas/${schema.id}/draft`, { as: PLAIN_USER }),
    // The list of drafts is unreleased work: curators only.
    await sendAs(request, 'GET', '/metadata-schemas/drafts', { as: PLAIN_USER }),
    await sendAs(request, 'POST', `/metadata-schemas/${schema.id}/versions`, {
      as: PLAIN_USER,
      json: { version: '9.9.9' },
    }),
  ];
  for (const response of refused) {
    expect(response.status, response.text).toBe(403);
    expect(response.contentType).toContain('application/json');
    expect(errorOf(response.text)).toEqual(expect.any(String));
  }

  // Nothing they tried got through: still one version, and no draft was opened.
  const versions = JSON.parse(
    (await callApi(request, `/metadata-schemas/${schema.id}/versions`)).text,
  );
  expect(versions).toMatchObject({ total: 1 });
  expect((await callApi(request, `/metadata-schemas/${schema.id}/draft`)).status).toBe(404);
});

test('a schema records who created it and who released each version', async ({ request, page }) => {
  const label = `E2E Authorship ${Date.now()}`;
  const schema = await createReleasedSchema(request, label, SHACL);

  const summary = JSON.parse((await callApi(request, `/metadata-schemas/${schema.id}`)).text);
  expect(summary).toMatchObject({ created_by: 'testuser' });
  const versions = JSON.parse(
    (await callApi(request, `/metadata-schemas/${schema.id}/versions`)).text,
  );
  expect(versions.items[0]).toMatchObject({ released_by: 'testuser' });

  // The curator sees both on the pages, and the controls that change the schema.
  await page.goto(`/schemas/${schema.id}`);
  await expect(page.getByText('by testuser')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start a draft' })).toBeVisible();

  await page.goto(`/schemas/${schema.id}/versions`);
  await expect(page.getByRole('columnheader', { name: 'Released by' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'testuser' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Release a new version' })).toBeVisible();

  await page.goto('/schemas');
  await expect(page.getByRole('link', { name: 'New schema' })).toBeVisible();
});
