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
async function fetchTestUserToken(request: APIRequestContext): Promise<string> {
  const response = await request.post(KEYCLOAK_TOKEN_URL, {
    form: {
      grant_type: 'password',
      client_id: 'fair-data-point-client',
      username: 'testuser',
      password: 'testuser',
    },
  });
  const body = (await response.json()) as { access_token: string };
  return body.access_token;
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

/** Submits a resource directly via the API against an already-released schema. */
export async function createResource(
  request: APIRequestContext,
  schemaId: string,
  turtle: string,
): Promise<string> {
  const token = await fetchTestUserToken(request);
  const response = await request.post(`${API_BASE_URL}/resources?schema_ids=${schemaId}`, {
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
