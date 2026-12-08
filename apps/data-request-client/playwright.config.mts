import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';
import { mockClientId, mockClientSecret } from './e2e/support/dataverse-mock';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4202';
const userAuthFile = './e2e/.auth/user.json';

/**
 * The stack the specs run against:
 *
 *   data-request-client :4202 -> data-request-server :8083 -> dataverse-mock :8084
 *                                                          \-> metadata-point-stub :8085 (the catalog)
 *
 * Dataverse is the mock (tools/dataverse-mock), so no environment of Health-RI's is touched and
 * what a spec creates disappears when the mock stops. The server reaches the mock exactly as it
 * would reach a real environment: it fetches a token from the mock's Entra-style endpoint first.
 * Specs never reset the mock, since a developer may be using the same one; they use titles of
 * their own instead.
 *
 * See https://playwright.dev/docs/test-configuration.
 *
 * Generated as a .mts file so Node forces ESM regardless of workspace `type` (see the other
 * clients' playwright.config.mts).
 *
 * Requires `docker compose up -d` (Keycloak) running separately: see the
 * `e2e-playwright-testing` skill. Playwright itself starts everything else below.
 */
export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './e2e' }),
  // One spec file at a time: they share the mock's data.
  workers: 1,
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'node apps/data-request-client/e2e/support/metadata-point-stub.mjs 8085',
      url: 'http://localhost:8085/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
    },
    {
      command: 'cargo run -p dataverse-mock',
      url: 'http://localhost:8084/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        PORT: '8084',
        DATAVERSE_MOCK_CLIENT_ID: mockClientId,
        DATAVERSE_MOCK_CLIENT_SECRET: mockClientSecret,
      },
    },
    {
      command: 'cargo run -p data-request-server',
      url: 'http://localhost:8083/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        PORT: '8083',
        KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/healthri',
        KEYCLOAK_AUDIENCE: 'data-request-client',
        DATAVERSE_BASE_URL: 'http://localhost:8084/api/data/v9.2/',
        DATAVERSE_TOKEN_URL: 'http://localhost:8084/mock-tenant/oauth2/v2.0/token',
        DATAVERSE_CLIENT_ID: mockClientId,
        DATAVERSE_CLIENT_SECRET: mockClientSecret,
        DATAVERSE_SCOPE: 'http://localhost:8084/.default',
        DATAVERSE_REQUEST_TIMEOUT_SECS: '30',
        DATASET_SPARQL_ENDPOINTS: 'http://localhost:8085/sparql',
        DATASET_REQUEST_TIMEOUT_SECS: '10',
        DATASET_MAX_RESPONSE_BYTES: '1048576',
      },
    },
    {
      command: 'npx nx serve data-request-client',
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
