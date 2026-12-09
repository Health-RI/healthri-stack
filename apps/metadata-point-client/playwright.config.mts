import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4200';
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
      command: 'cargo run -p metadata-point-server',
      url: 'http://localhost:8081/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        DATABASE_URL: 'postgres://metadata_point:metadata_point@localhost:5432/metadata_point',
        KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/healthri',
        KEYCLOAK_AUDIENCE: 'metadata-point-client',
        PORT: '8081',
        TRIPLE_STORE_DIR: './data/triple-store',
        SPARQL_TIMEOUT_SECONDS: '10',
        SPARQL_MAX_RESULTS: '10000',
        METADATA_POINT_TITLE: 'Test Metadata Point',
        METADATA_POINT_DESCRIPTION: 'A Metadata Point used by the end-to-end tests.',
        METADATA_POINT_PUBLISHER: 'Health-RI',
      },
    },
    {
      command: 'npx nx serve metadata-point-client',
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
