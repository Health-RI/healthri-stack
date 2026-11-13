import { expect, test } from '@playwright/test';
import {
  PLAIN_USER,
  callApi,
  createReleasedSchema,
  createResource,
  createUnlinkedResource,
  listResources,
  releaseNextVersion,
  sendAs,
  updateResource,
} from './support/api-client';

const PREFIXES = '@prefix dct: <http://purl.org/dc/terms/> . @prefix ex: <urn:e2e:> . ';
const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .
ex:AttentionShape a sh:NodeShape ;
    sh:targetClass ex:AttentionThing ;
    sh:property [ sh:path <http://purl.org/dc/terms/title> ; sh:name "Title" ] .
`;

const turtle = (id: string, title: string, description?: string): string =>
  `${PREFIXES}<urn:e2e:attention:${id}> a ex:AttentionThing ; dct:title "${title}"` +
  (description === undefined ? ' .' : ` ; dct:description "${description}" .`);

interface Listed {
  items: {
    id: string;
    owned_by_me: boolean;
    updated_at: string;
    schema_links: { outdated: boolean }[];
  }[];
  total: number;
}

const list = async (
  request: Parameters<typeof listResources>[0],
  params: Record<string, string>,
): Promise<Listed> => {
  const { status, body } = await listResources(request, new URLSearchParams(params));
  expect(status).toBe(200);
  return body as Listed;
};

test('finds the resources with no description', async ({ request }) => {
  const suffix = Date.now();
  const bare = await createUnlinkedResource(
    request,
    turtle(`${suffix}:bare`, `Attention ${suffix}`),
  );
  await createUnlinkedResource(
    request,
    turtle(`${suffix}:full`, `Attention ${suffix}`, 'Described'),
  );

  const found = await list(request, { q: `Attention ${suffix}`, no_description: 'true' });

  expect(found.items.map((item) => item.id)).toEqual([bare]);
});

test('finds the resources on a schema version that a newer release has replaced', async ({
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Outdated ${suffix}`, SHACL);
  const old = await createResource(
    request,
    schema.id,
    turtle(`${suffix}:old`, `Outdated ${suffix}`),
  );
  await releaseNextVersion(request, schema.id, '1.1.0', SHACL);
  const fresh = await createResource(
    request,
    schema.id,
    turtle(`${suffix}:new`, `Outdated ${suffix}`),
  );

  const outdated = await list(request, { schema_ids: schema.id, outdated_schema: 'true' });
  expect(outdated.items.map((item) => item.id)).toEqual([old]);
  expect(outdated.items[0]?.schema_links.map((link) => link.outdated)).toEqual([true]);

  const everything = await list(request, { schema_ids: schema.id });
  expect(everything.total).toBe(2);
  const freshItem = everything.items.find((item) => item.id === fresh);
  expect(freshItem?.schema_links.map((link) => link.outdated)).toEqual([false]);

  // "No schema" and "an outdated schema" cannot both be true of a resource.
  const refused = await listResources(
    request,
    new URLSearchParams({ no_schema: 'true', outdated_schema: 'true' }),
  );
  expect(refused.status).toBe(400);
});

test('lists what changed since a moment, so a client can read on from where it stopped', async ({
  request,
}) => {
  const suffix = Date.now();
  const first = await createUnlinkedResource(request, turtle(`${suffix}:a`, `Sync ${suffix}`));
  const [firstSeen] = (await list(request, { q: `Sync ${suffix}` })).items;
  const watermark = firstSeen?.updated_at ?? '';
  expect(watermark).not.toBe('');

  const second = await createUnlinkedResource(request, turtle(`${suffix}:b`, `Sync ${suffix}`));
  const afterSecond = await list(request, { q: `Sync ${suffix}`, updated_since: watermark });
  expect(afterSecond.items.map((item) => item.id)).toEqual([second]);

  // An edit moves a resource past the watermark again.
  await updateResource(request, first, turtle(`${suffix}:a`, `Sync ${suffix}`, 'Edited'));
  const afterEdit = await list(request, { q: `Sync ${suffix}`, updated_since: watermark });
  expect(afterEdit.items.map((item) => item.id).sort()).toEqual([first, second].sort());

  const refused = await listResources(request, new URLSearchParams({ updated_since: 'yesterday' }));
  expect(refused.status).toBe(400);
});

test('a record answers "has it changed?" with a bodyless 304, and a new ETag once it has', async ({
  request,
}) => {
  const suffix = Date.now();
  const id = await createUnlinkedResource(request, turtle(`${suffix}:etag`, `Cached ${suffix}`));

  const first = await callApi(request, `/resources/${id}`);
  expect(first.status).toBe(200);
  const etag = first.headers['etag'];
  expect(etag).toBeTruthy();
  expect(first.headers['last-modified']).toBeTruthy();
  expect(first.headers['cache-control']).toContain('private');

  const unchanged = await callApi(request, `/resources/${id}`, {
    headers: { 'If-None-Match': etag ?? '' },
  });
  expect(unchanged.status).toBe(304);
  expect(unchanged.text).toBe('');
  expect(unchanged.headers['etag']).toBe(etag);

  // The JSON's ETag says nothing about the Turtle: that representation is sent in full.
  const turtleAsk = await callApi(request, `/resources/${id}`, {
    accept: 'text/turtle',
    headers: { 'If-None-Match': etag ?? '' },
  });
  expect(turtleAsk.status).toBe(200);
  expect(turtleAsk.contentType).toContain('text/turtle');
  expect(turtleAsk.headers['etag']).not.toBe(etag);

  await updateResource(request, id, turtle(`${suffix}:etag`, `Cached ${suffix}`, 'Changed'));
  const changed = await callApi(request, `/resources/${id}`, {
    headers: { 'If-None-Match': etag ?? '' },
  });
  expect(changed.status).toBe(200);
  expect(changed.headers['etag']).not.toBe(etag);
});

test("a record says whether it is the reader's own, and never who owns it", async ({ request }) => {
  const id = await createUnlinkedResource(request, turtle(`${Date.now()}:own`, 'Owned'));

  const asOwner = JSON.parse((await callApi(request, `/resources/${id}`)).text);
  expect(asOwner.owned_by_me).toBe(true);
  expect(asOwner).not.toHaveProperty('owner_subject');

  const asOther = JSON.parse((await callApi(request, `/resources/${id}`, { as: PLAIN_USER })).text);
  expect(asOther.owned_by_me).toBe(false);
  expect(asOther).not.toHaveProperty('owner_subject');
  // The name it was submitted under is still shown, as who to ask.
  expect(asOther.owner_name).toBe('testuser');
});

test('the ETag also moves when a schema link is made, which leaves the record itself alone', async ({
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(request, `E2E Etag Link ${suffix}`, SHACL);
  const id = await createUnlinkedResource(request, turtle(`${suffix}:link`, `Linked ${suffix}`));
  const before = await callApi(request, `/resources/${id}`);

  const linked = await sendAs(request, 'POST', `/resources/${id}/schema-links/${schema.id}`);
  expect(linked.status).toBe(201);

  const after = await callApi(request, `/resources/${id}`, {
    headers: { 'If-None-Match': before.headers['etag'] ?? '' },
  });
  expect(after.status).toBe(200);
  expect(after.headers['etag']).not.toBe(before.headers['etag']);
  expect(JSON.parse(after.text).schema_links).toHaveLength(1);
});
