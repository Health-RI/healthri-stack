import { test, expect } from '@playwright/test';
import {
  PLAIN_USER,
  callApi,
  createDraftResource,
  createUnlinkedResource,
  sendAs,
} from './support/api-client';

const ADMIN = { username: 'adminuser', password: 'adminuser' } as const;

function datasetTurtle(subject: string, title: string): string {
  return `@prefix dct: <http://purl.org/dc/terms/> . @prefix dcat: <http://www.w3.org/ns/dcat#> .
<${subject}> a dcat:Dataset ; dct:title "${title}" .`;
}

// What this Metadata Point publishes is open to anyone: published records and released schemas need no
// account. Who owns or released them (usernames) is not shown to a visitor, drafts are never shown
// to anyone but whoever may edit them, and everything that changes something still needs a login.
test.describe('the API without an account', () => {
  test('serves published records and schemas, without the people behind them', async ({
    request,
  }) => {
    const suffix = Date.now();
    const id = await createUnlinkedResource(
      request,
      datasetTurtle(`https://data.e2e.example/public/${suffix}`, `E2E Public ${suffix}`),
    );

    const record = await callApi(request, `/resources/${id}`, { authenticated: false });
    expect(record.status).toBe(200);
    const body = JSON.parse(record.text) as { title: string; owner_name?: string | null };
    expect(body.title).toBe(`E2E Public ${suffix}`);
    expect(body.owner_name ?? null).toBeNull();

    const signedIn = await callApi(request, `/resources/${id}`, { as: PLAIN_USER });
    expect((JSON.parse(signedIn.text) as { owner_name: string }).owner_name).toBe('testuser');

    const list = await callApi(request, '/resources?page_size=5', { authenticated: false });
    expect(list.status).toBe(200);
    const schemas = await callApi(request, '/metadata-schemas?page_size=5', {
      authenticated: false,
    });
    expect(schemas.status).toBe(200);
    for (const schema of (JSON.parse(schemas.text) as { items: { created_by?: string | null }[] })
      .items) {
      expect(schema.created_by ?? null).toBeNull();
    }
  });

  test('says "mine" needs someone signed in, and still refuses changes', async ({ request }) => {
    const mine = await callApi(request, '/resources?mine=true', { authenticated: false });
    expect(mine.status).toBe(400);
    expect(mine.text).toContain('sign in');

    const me = await callApi(request, '/me', { authenticated: false });
    expect(me.status).toBe(401);
    const response = await request.post('http://localhost:8081/api/resources', {
      headers: { 'Content-Type': 'text/turtle' },
      data: datasetTurtle('urn:e2e:public:refused', 'Refused'),
    });
    expect(response.status()).toBe(401);
  });

  test('refuses a token that is sent but not valid, instead of serving it as a visitor', async ({
    request,
  }) => {
    const response = await callApi(request, '/resources', {
      authenticated: false,
      headers: { Authorization: 'Bearer not-a-token' },
    });
    expect(response.status).toBe(401);
  });
});

test('a draft record is only there for whoever may edit it', async ({ request }) => {
  const suffix = Date.now();
  const id = await createDraftResource(
    request,
    datasetTurtle(`https://data.e2e.example/draft/${suffix}`, `E2E Draft ${suffix}`),
  );

  for (const path of [`/resources/${id}`, `/resources/${id}/effective-shacl`]) {
    expect((await callApi(request, path, { authenticated: false })).status).toBe(404);
    expect((await callApi(request, path, { as: PLAIN_USER })).status).toBe(404);
    expect((await callApi(request, path)).status).toBe(200);
    expect((await callApi(request, path, { as: ADMIN })).status).toBe(200);
  }

  // Once published, it is everyone's.
  const published = await sendAs(request, 'POST', `/resources/${id}/publish`);
  expect(published.status).toBe(204);
  expect((await callApi(request, `/resources/${id}`, { authenticated: false })).status).toBe(200);
});

test.describe('a visitor who is not signed in', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('reads the catalogue, a record and the schemas, without the controls for changing them', async ({
    page,
    request,
  }) => {
    const suffix = Date.now();
    const title = `E2E Visitor record ${suffix}`;
    await createUnlinkedResource(
      request,
      datasetTurtle(`https://data.e2e.example/visitor/${suffix}`, title),
    );

    await page.goto(`/resources?q=${encodeURIComponent(title)}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Catalogue' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New resource' })).toHaveCount(0);
    await expect(page.getByText('Record keeping')).toHaveCount(0);

    await page.getByRole('link', { name: title }).click();
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
    await expect(page.getByText('testuser')).toHaveCount(0);
    await expect(page.getByText('Your session has ended')).toHaveCount(0);

    await page.goto('/schemas');
    await expect(page.getByRole('heading', { level: 1, name: 'Metadata schemas' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New schema' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Log in' }).first()).toBeVisible();
  });

  test("reads a schema's versions without being told a session ended", async ({
    page,
    request,
  }) => {
    const schemas = await callApi(request, '/metadata-schemas?page_size=1', {
      authenticated: false,
    });
    const [schema] = (JSON.parse(schemas.text) as { items: { id: string }[] }).items;
    expect(schema).toBeDefined();

    // Nothing on this page may ask for the draft: that is for schema curators, and its 401 would
    // be taken for an ended session.
    const draftRequests: string[] = [];
    page.on('request', (sent) => {
      if (sent.url().includes(`/metadata-schemas/${schema.id}/draft`)) {
        draftRequests.push(sent.url());
      }
    });

    await page.goto(`/schemas/${schema.id}/versions`);
    await expect(page.getByRole('heading', { level: 1, name: 'Versions' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Released versions' })).toBeVisible();
    await expect(page.getByText('Release a new version')).toHaveCount(0);
    await expect(page.getByText('Your session has ended')).toHaveCount(0);
    expect(draftRequests).toEqual([]);
  });

  test('is asked to log in only when going to change something', async ({ page }) => {
    await page.goto('/resources/create');
    await expect(page).toHaveURL(/\/realms\/healthri\/protocol\/openid-connect\/auth/);
  });
});
