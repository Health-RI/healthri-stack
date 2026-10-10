import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4201';
const authFile = './e2e/.auth/user.json';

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
        DATABASE_URL:
          'postgres://federated_catalog:federated_catalog@localhost:5432/federated_catalog',
        KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/healthri',
        KEYCLOAK_AUDIENCE: 'federated-catalog-client',
        PORT: '8082',
        // Added after federated-catalog-server grew its federation config (see its .env.example)
        // - this block predates that and was never updated, so the server failed to start under
        // e2e at all until these were added.
        PUBLIC_BASE_URL: 'http://localhost:8082',
        DCAT_CACHE_TTL_SECS: '60',
        FEDERATION_REQUEST_TIMEOUT_SECS: '10',
        FEDERATION_MAX_HOPS: '6',
        FEDERATION_MAX_CONCURRENCY: '8',
        FEDERATION_MAX_RESPONSE_BYTES: '10485760',
        FEDERATION_MAX_RESULTS_PER_SOURCE: '100',
      },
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
      use: { ...devices['Desktop Chrome'], storageState: authFile },
      dependencies: ['setup'],
    },
  ],
});
