import type { Page, Route } from '@playwright/test';

/**
 * Everything a signed-in page needs from outside the browser, answered in-process, so the visual
 * suite runs against nothing but the Angular dev server: no Keycloak, no metadata-point-server,
 * no Postgres. The rendering is real; only the data is fixed. Behavior against the real stack is
 * the e2e specs' job, not this suite's.
 *
 * Origins are the ones in `public/config.json`, which `nx serve` serves.
 */
const KEYCLOAK_REALM_URL = 'http://localhost:8080/realms/healthri';
const OIDC = `${KEYCLOAK_REALM_URL}/protocol/openid-connect`;
const API_ORIGIN = 'http://localhost:8081';

/** Fixed token times, so nothing a page renders can depend on when the suite ran. */
const ISSUED_AT = Date.UTC(2026, 0, 1) / 1000;
const EXPIRES_AT = Date.UTC(2036, 0, 1) / 1000;

const USER = {
  sub: '00000000-0000-4000-8000-000000000001',
  preferred_username: 'visual-user',
  email: 'visual-user@example.org',
};

/** `keycloak-js` only decodes a token's payload; signatures are the server's job, and there's no server here. */
function unsignedJwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}

const SCHEMAS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    label: 'DCAT-AP Dataset',
    version: '3.0.0',
    abstract_schema: false,
    resource_count: 12,
    target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
    created_at: '2026-03-02T09:15:00Z',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    label: 'Health-RI Core',
    version: '1.4.2',
    abstract_schema: true,
    resource_count: 0,
    target_classes: ['http://www.w3.org/ns/dcat#Resource'],
    created_at: '2026-02-11T14:40:00Z',
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    label: 'Distribution',
    version: '2.1.0',
    abstract_schema: false,
    resource_count: 5,
    target_classes: [
      'http://www.w3.org/ns/dcat#Distribution',
      'http://www.w3.org/ns/dcat#DataService',
      'http://xmlns.com/foaf/0.1/Document',
    ],
    created_at: '2026-04-20T11:05:00Z',
  },
];

const RESOURCES = [
  {
    id: 'https://metadata-point.example.org/resource/cohort-study',
    owner_subject: USER.sub,
    state: 'published',
    created_at: '2026-05-06T08:30:00Z',
    schema_links: [
      {
        schema_id: SCHEMAS[0].id,
        label: SCHEMAS[0].label,
        version: SCHEMAS[0].version,
        metadata_schema_version_id: '44444444-4444-4444-8444-444444444444',
      },
    ],
  },
  {
    id: 'https://metadata-point.example.org/resource/biobank-samples',
    owner_subject: '00000000-0000-4000-8000-000000000002',
    state: 'draft',
    created_at: '2026-06-18T16:02:00Z',
    schema_links: [],
  },
];

/** Fixed `GET` responses by path. A `Map`, not an object, so a request path can never reach a prototype key. */
const API_RESPONSES = new Map<string, unknown>([
  ['/api/me', { ...USER, roles: ['admin'] }],
  ['/api/metadata-schemas', SCHEMAS],
  ['/api/resources', RESOURCES],
  // The search page asks which properties the listed resources use, to rank its facets by; an
  // empty answer leaves them ranked by the schemas alone.
  ['/api/search/sparql', { head: { vars: ['predicate'] }, results: { bindings: [] } }],
]);

/** Requests this fake didn't recognize - a spec asserts this stays empty, so a page can't silently render an error state. */
export type UnhandledRequests = string[];

export async function installFakeBackend(page: Page): Promise<UnhandledRequests> {
  const unhandled: UnhandledRequests = [];
  let nonce = '';

  // keycloak-js's `check-sso` first probes 3rd-party cookies in an iframe. Answering
  // "unsupported" turns off both of its iframes (silent SSO and session polling), so the whole
  // login becomes one `prompt=none` redirect plus one token request, both answered below.
  await page.route(`${OIDC}/3p-cookies/step1.html`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: "<script>window.parent.postMessage('unsupported', '*');</script>",
    }),
  );

  await page.route(`${OIDC}/auth?**`, (route) => {
    const params = new URL(route.request().url()).searchParams;
    nonce = params.get('nonce') ?? '';
    const callback = new URLSearchParams({
      state: params.get('state') ?? '',
      session_state: 'visual-session',
      code: 'visual-code',
    });
    return route.fulfill({
      status: 302,
      headers: { location: `${params.get('redirect_uri') ?? ''}#${callback.toString()}` },
    });
  });

  await page.route(`${OIDC}/token`, (route) => {
    const common = { ...USER, iss: KEYCLOAK_REALM_URL, iat: ISSUED_AT, exp: EXPIRES_AT };
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: unsignedJwt({ ...common, aud: 'metadata-point-client', typ: 'Bearer' }),
        refresh_token: unsignedJwt({ ...common, typ: 'Refresh' }),
        // keycloak-js rejects an id_token whose nonce doesn't match the one it sent.
        id_token: unsignedJwt({ ...common, aud: 'metadata-point-client', typ: 'ID', nonce }),
        token_type: 'Bearer',
        expires_in: EXPIRES_AT - ISSUED_AT,
      }),
    });
  });

  await page.route(`${API_ORIGIN}/**`, (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === 'GET' && API_RESPONSES.has(pathname)) {
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(API_RESPONSES.get(pathname)),
      });
    }
    unhandled.push(`${route.request().method()} ${pathname}`);
    return route.fulfill({ status: 501, body: 'not faked by visual/support/fake-backend.ts' });
  });

  // The Lato web font is a network fetch from Google Fonts. Blocking it keeps the suite fully
  // hermetic: baselines render in the theme's own fallback stack, identically every run.
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());

  return unhandled;
}
