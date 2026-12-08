import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4201';
const userAuthFile = './e2e/.auth/user.json';

/**
 * The federation topology the specs run against (see `e2e/federation.spec.ts`):
 *
 *   federated-catalog-server :8082 (the client's own API, "parent")
 *     |- metadata-point-server "alpha" :8091
 *     '- federated-catalog-server "nested" :8093
 *          |- metadata-point-server "alpha" :8091   (also reachable via the parent directly)
 *          '- metadata-point-server "beta"  :8092
 *
 * Each extra instance is the same binary as the app's own, with its own port, database and (for
 * Metadata Points) triple-store directory, so none of them touches the dev instances' data. The databases
 * come from tools/docker/postgres-init; the sources are registered by the spec through the API.
 */
const keycloakEnv = { KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/healthri' };
const metadataPointEnv = (name: string, port: number) => ({
  ...keycloakEnv,
  DATABASE_URL: `postgres://metadata_point:metadata_point@localhost:5432/metadata_point_e2e_${name}`,
  KEYCLOAK_AUDIENCE: 'metadata-point-client',
  PORT: String(port),
  TRIPLE_STORE_DIR: `./data/e2e/${name}`,
  SPARQL_TIMEOUT_SECONDS: '10',
  SPARQL_MAX_RESULTS: '10000',
  METADATA_POINT_TITLE: `E2E Metadata Point ${name}`,
  METADATA_POINT_DESCRIPTION: 'A Metadata Point used by the federated catalog end-to-end tests.',
  METADATA_POINT_PUBLISHER: 'Health-RI',
});
const catalogEnv = {
  ...keycloakEnv,
  KEYCLOAK_AUDIENCE: 'federated-catalog-client',
  FIELDS_CACHE_TTL_SECS: '60',
  FEDERATION_REQUEST_TIMEOUT_SECS: '10',
  FEDERATION_MAX_HOPS: '6',
  FEDERATION_MAX_CONCURRENCY: '8',
  FEDERATION_MAX_RESPONSE_BYTES: '10485760',
  FEDERATION_MAX_RESULTS_PER_SOURCE: '100',
};

/**
 * See https://playwright.dev/docs/test-configuration.
 *
 * Generated as a .mts file so Node forces ESM regardless of workspace
 * `type`. Playwright routes `.mts` through its ESM loader (dynamic import,
 * bypassing the pirates CJS-compile path), and Nx's native TS strip loads
 * `.mts` directly. Playwright's configLoader auto-discovers
 * `playwright.config.mts` via its extension list
 * (.ts/.js/.mts/.mjs/.cts/.cjs).
 *
 * Requires `docker compose up -d` (Postgres + Keycloak) running separately —
 * see the `e2e-playwright-testing` skill. Playwright itself starts the
 * paired Rust API and the Angular dev server below.
 */
export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './e2e' }),
  // One spec file at a time: they share the parent catalog's database, and a source one file
  // adds would show up in another's search results.
  workers: 1,
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'cargo run -p federated-catalog-server',
      url: 'http://localhost:8082/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        ...catalogEnv,
        DATABASE_URL:
          'postgres://federated_catalog:federated_catalog@localhost:5432/federated_catalog',
        PORT: '8082',
        PUBLIC_BASE_URL: 'http://localhost:8082',
      },
    },
    {
      command: 'cargo run -p federated-catalog-server',
      url: 'http://localhost:8093/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        ...catalogEnv,
        DATABASE_URL:
          'postgres://federated_catalog:federated_catalog@localhost:5432/federated_catalog_e2e_nested',
        PORT: '8093',
        PUBLIC_BASE_URL: 'http://localhost:8093',
      },
    },
    {
      command: 'cargo run -p metadata-point-server',
      url: 'http://localhost:8091/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: metadataPointEnv('alpha', 8091),
    },
    {
      command: 'cargo run -p metadata-point-server',
      url: 'http://localhost:8092/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: metadataPointEnv('beta', 8092),
    },
    {
      command: 'npx nx serve federated-catalog-client',
      url: baseURL,
      reuseExistingServer: true,
      cwd: workspaceRoot,
    },
  ],
  projects: [
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState: userAuthFile },
      dependencies: ['setup'],
    },
  ],
});
