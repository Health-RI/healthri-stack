import type { APIRequestContext } from '@playwright/test';

// Matches playwright.config.mts's own webServer env block (KEYCLOAK_ISSUER_URL, PORT) — this
// file plays the same "test harness's own config" role as that one, not application code, so
// inlining these rather than reading a .env file matches that existing convention.
const KEYCLOAK_TOKEN_URL = 'http://localhost:8080/realms/healthri/protocol/openid-connect/token';
const API_BASE_URL = 'http://localhost:8081/api';

/**
 * Fetches a fresh access token for the seeded testuser via the password grant — the same flow
 * `tools/seed-data` and the `angular-keycloak-app` skill's "Local Keycloak, for testing without
 * a browser" note use. Used to arrange fixture data directly against the API rather than
 * through the UI: milestone 1/2 are read-only browsing, and there's no create-schema/
 * submit-resource UI yet to drive instead.
 */
async function fetchToken(
  request: APIRequestContext,
  username: string,
  password: string,
): Promise<string> {
  const response = await request.post(KEYCLOAK_TOKEN_URL, {
    form: {
      grant_type: 'password',
      client_id: 'fair-data-point-client',
      username,
      password,
    },
  });
  const body = (await response.json()) as { access_token: string };
  return body.access_token;
}

async function fetchTestUserToken(request: APIRequestContext): Promise<string> {
  return fetchToken(request, 'testuser', 'testuser');
}

/** A seeded user with no roles at all, who may read schemas but not change them. */
export const PLAIN_USER = { username: 'otheruser', password: 'otheruser' } as const;

/**
 * Sends `method` `/api{path}` as a signed-in user and returns what the server answered, whatever
 * the status. `as` is a seeded user (the test user, a curator, by default). For specs of who is
 * allowed to do what, where the refusal is the point.
 */
export async function sendAs(
  request: APIRequestContext,
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { as?: { username: string; password: string }; json?: unknown } = {},
): Promise<ApiResponse> {
  const user = options.as ?? { username: 'testuser', password: 'testuser' };
  const token = await fetchToken(request, user.username, user.password);
  const response = await request.fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(options.json === undefined ? {} : { data: options.json }),
  });
  return {
    status: response.status(),
    contentType: response.headers()['content-type'] ?? null,
    text: await response.text(),
    headers: response.headers(),
  };
}

/**
 * The seeded testuser's actual `sub` claim (a Keycloak-assigned UUID, not the literal string
 * "testuser") — resources.owner_subject is stamped from this, so a test asserting on a
 * resource's owner needs the real value rather than guessing at it.
 */
export async function fetchTestUserSubject(request: APIRequestContext): Promise<string> {
  const token = await fetchTestUserToken(request);
  const response = await request.get(`${API_BASE_URL}/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const { sub } = (await response.json()) as { sub: string };
  return sub;
}

export interface CreatedSchema {
  id: string;
  label: string;
}

/**
 * Creates a metadata schema and releases it as version 1.0.0 directly via the API, returning
 * its id for the test to navigate to. Each call should pass a label unique to that test run
 * (e.g. suffixed with `Date.now()`) — schemas persist in Postgres across runs, and tests assert
 * by searching for their own created label rather than assuming the list is otherwise empty.
 * `extendSchemaIds` composes this schema on top of already-released ones (e.g. an abstract base
 * shape) the same way `schema-editor`'s real UI does — see `resource-editor.spec.ts`'s
 * composition test for why this matters for the generated form specifically.
 */
export async function createReleasedSchema(
  request: APIRequestContext,
  label: string,
  shaclDocument: string,
  extendSchemaIds: string[] = [],
): Promise<CreatedSchema> {
  const token = await fetchTestUserToken(request);
  const headers = { Authorization: `Bearer ${token}` };

  const createResponse = await request.post(`${API_BASE_URL}/metadata-schemas`, {
    headers,
    data: {
      label,
      shacl_document: shaclDocument,
      abstract_schema: false,
      extend_schema_ids: extendSchemaIds,
    },
  });
  const { id } = (await createResponse.json()) as { id: string };

  await request.post(`${API_BASE_URL}/metadata-schemas/${id}/versions`, {
    headers,
    data: { version: '1.0.0' },
  });

  return { id, label };
}

/** Posts a resource's Turtle to `path` (which may carry a `schema_ids` query) and returns its id. */
async function postResource(
  request: APIRequestContext,
  path: string,
  turtle: string,
): Promise<string> {
  const token = await fetchTestUserToken(request);
  const response = await request.post(`${API_BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/turtle' },
    data: turtle,
  });
  if (!response.ok()) {
    throw new Error(
      `Creating the resource failed (${response.status()}): ${await response.text()}`,
    );
  }
  const { id } = (await response.json()) as { id: string };
  return id;
}

/** Submits a resource directly via the API against an already-released schema. */
export function createResource(
  request: APIRequestContext,
  schemaId: string,
  turtle: string,
): Promise<string> {
  return postResource(request, `/resources?schema_ids=${schemaId}`, turtle);
}

/**
 * Posts `turtle` as a new published resource with no schema, as the test user, and returns what
 * the server answered whatever the status: for specs where a refusal is the point.
 */
export async function tryCreateResource(
  request: APIRequestContext,
  turtle: string,
): Promise<{ status: number; error: string }> {
  const token = await fetchTestUserToken(request);
  const response = await request.post(`${API_BASE_URL}/resources`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/turtle' },
    data: turtle,
  });
  const body = (await response.json().catch(() => ({}))) as { error?: unknown };
  return { status: response.status(), error: typeof body.error === 'string' ? body.error : '' };
}

/** Saves a resource as a draft (not published, linked to no schema) as the test user. */
export function createDraftResource(request: APIRequestContext, turtle: string): Promise<string> {
  return postResource(request, '/resources/draft', turtle);
}

/** Submits a resource directly via the API, linked to every one of several released schemas. */
export function createResourceLinkedTo(
  request: APIRequestContext,
  schemaIds: readonly string[],
  turtle: string,
): Promise<string> {
  return postResource(request, `/resources?schema_ids=${schemaIds.join(',')}`, turtle);
}

/** Submits a resource directly via the API with no schema to conform to, so it is linked to none. */
export function createUnlinkedResource(
  request: APIRequestContext,
  turtle: string,
): Promise<string> {
  return postResource(request, '/resources', turtle);
}

/** Replaces a resource's Turtle through the API, keeping the schemas it is linked to. */
export async function updateResource(
  request: APIRequestContext,
  id: string,
  turtle: string,
): Promise<void> {
  const token = await fetchTestUserToken(request);
  const response = await request.put(`${API_BASE_URL}/resources/${id}`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/turtle' },
    data: turtle,
  });
  if (!response.ok()) {
    throw new Error(
      `Updating the resource failed (${response.status()}): ${await response.text()}`,
    );
  }
}

/**
 * Calls `GET /api/resources` with `query` as the test user and returns the status and body, so a
 * spec can check what the server itself answers (a page, or a refusal) without going through the UI.
 */
export async function listResources(
  request: APIRequestContext,
  query: URLSearchParams,
): Promise<{ status: number; body: unknown }> {
  const token = await fetchTestUserToken(request);
  const response = await request.get(`${API_BASE_URL}/resources?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: response.status(), body: await response.json().catch(() => null) };
}

/** What `callApi` got back, with the body as text so a spec can check it is (or is not) JSON. */
export interface ApiResponse {
  status: number;
  contentType: string | null;
  text: string;
  /** The response headers, names in lower case. */
  headers: Record<string, string>;
}

/**
 * Calls `GET /api{path}` and returns what the server answered, whatever the status. For specs of
 * the API's own contract (how it refuses, what it negotiates), where a header or the lack of a
 * token is the point. Signs in as the test user unless `authenticated` is false.
 */
export async function callApi(
  request: APIRequestContext,
  path: string,
  options: {
    accept?: string;
    authenticated?: boolean;
    /** A seeded user to sign in as instead of the test user. */
    as?: { username: string; password: string };
    /** Further request headers, such as `If-None-Match`. */
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.accept !== undefined) {
    headers['Accept'] = options.accept;
  }
  if (options.authenticated !== false) {
    const user = options.as ?? { username: 'testuser', password: 'testuser' };
    headers['Authorization'] = `Bearer ${await fetchToken(request, user.username, user.password)}`;
  }
  const response = await request.get(`${API_BASE_URL}${path}`, { headers });
  return {
    status: response.status(),
    contentType: response.headers()['content-type'] ?? null,
    text: await response.text(),
    headers: response.headers(),
  };
}

/**
 * Releases `version` of an existing schema family through the API, as a curator: opens a draft with
 * `shacl` and releases it. For arranging a family with more than one version.
 */
export async function releaseNextVersion(
  request: APIRequestContext,
  schemaId: string,
  version: string,
  shacl: string,
): Promise<void> {
  const draft = {
    label: `Released ${version}`,
    shacl_document: shacl,
    abstract_schema: false,
    extend_schema_ids: [],
  };
  const opened = await sendAs(request, 'POST', `/metadata-schemas/${schemaId}/draft`, {
    json: draft,
  });
  const released = await sendAs(request, 'POST', `/metadata-schemas/${schemaId}/versions`, {
    json: { version },
  });
  if (opened.status >= 300 || released.status >= 300) {
    throw new Error(`Releasing ${version} failed: ${opened.text} ${released.text}`);
  }
}
