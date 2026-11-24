import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4204';
const ownerAuthFile = './e2e/.auth/owner.json';

/**
 * See https://playwright.dev/docs/test-configuration.
 *
 * Generated as a .mts file so Node forces ESM regardless of workspace `type`.
 *
 * Requires `docker compose up -d` (Keycloak) running separately, with the realm that has the
 * `po-box-client` client and the `product-owner` role (`docker compose up -d --force-recreate
 * keycloak` after pulling a realm change) - see the `e2e-playwright-testing` skill. Playwright
 * itself starts the paired Rust API and the Angular dev server below. PO Box keeps no database
 * and, until a Jira and an Anthropic stand-in are wired in, calls nothing outside Keycloak.
 */
export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './e2e' }),
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'cargo run -p po-box-server',
      url: 'http://localhost:8094/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/healthri',
        KEYCLOAK_AUDIENCE: 'po-box-client',
        PORT: '8094',
        PRODUCTS_FILE: 'apps/po-box-server/products.json',
      },
    },
    {
      command: 'npx nx serve po-box-client',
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
      use: { ...devices['Desktop Chrome'], storageState: ownerAuthFile },
      dependencies: ['setup'],
    },
  ],
});
