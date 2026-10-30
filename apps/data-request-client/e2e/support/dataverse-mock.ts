import type { APIRequestContext } from '@playwright/test';

/**
 * What staff do in Dataverse's own app, done here against the mock the stack runs on: the part of
 * the journey this client has no screen for. The values are the pair the mock is started with in
 * playwright.config.mts.
 */
export const mockOrigin = 'http://localhost:8084';
export const mockClientId = 'data-request-server';
export const mockClientSecret = 'mock-secret';

const api = `${mockOrigin}/api/data/v9.2`;

async function token(request: APIRequestContext): Promise<string> {
  const response = await request.post(`${mockOrigin}/mock-tenant/oauth2/v2.0/token`, {
    form: {
      grant_type: 'client_credentials',
      client_id: mockClientId,
      client_secret: mockClientSecret,
      scope: `${mockOrigin}/.default`,
    },
  });
  return ((await response.json()) as { access_token: string }).access_token;
}

/**
 * Assigns a request to a provider, who is named by the name they signed in with (it is the last
 * name of their contact, which the server created the first time they used it).
 */
export async function assignProvider(
  request: APIRequestContext,
  requestId: string,
  providerName: string,
): Promise<void> {
  const headers = { Authorization: `Bearer ${await token(request)}` };
  const found = await request.get(`${api}/contacts`, {
    headers,
    params: { $filter: `lastname eq '${providerName}'`, $select: 'contactid' },
  });
  const contacts = ((await found.json()) as { value: { contactid: string }[] }).value;
  if (contacts.length !== 1) {
    throw new Error(`expected one contact named ${providerName}, found ${contacts.length}`);
  }
  await request.patch(`${api}/incidents(${requestId})`, {
    headers: { ...headers, 'If-Match': '*' },
    data: { 'gacheal_applicationreviewerid@odata.bind': `/contacts(${contacts[0].contactid})` },
  });
}
