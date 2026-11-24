import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4204';
const ownerAuthFile = './e2e/.auth/owner.json';
const jiraMockUrl = 'http://localhost:8095';
const anthropicMockUrl = 'http://localhost:8096';

/**
 * See https://playwright.dev/docs/test-configuration.
 *
 * Generated as a .mts file so Node forces ESM regardless of workspace `type`.
 *
 * Requires `docker compose up -d` (Keycloak) running separately, with the realm that has the
 * `po-box-client` client and the `product-owner` role (`docker compose up -d --force-recreate
 * keycloak` after pulling a realm change) - see the `e2e-playwright-testing` skill. Playwright
 * itself starts the paired Rust API, the Jira and Anthropic stand-ins it calls (`tools/jira-mock`,
 * `tools/anthropic-mock`: no real Jira site is written to and no API key is spent) and the Angular
 * dev server below. PO Box keeps no database.
 */
export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './e2e' }),
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'cargo run -p jira-mock',
      url: `${jiraMockUrl}/__mock/issues`,
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        PORT: '8095',
        JIRA_MOCK_FIXTURE: 'tools/jira-mock/fixtures/jira.json',
      },
    },
    {
      command: 'cargo run -p anthropic-mock',
      url: `${anthropicMockUrl}/__mock/requests`,
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: { PORT: '8096' },
    },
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
        ANTHROPIC_BASE_URL: anthropicMockUrl,
        ANTHROPIC_API_KEY: 'mock-key-not-a-secret',
        ANTHROPIC_MODEL: 'claude-sonnet-5-5',
        ANTHROPIC_EFFORT: 'medium',
        ANTHROPIC_MAX_TOKENS: '8000',
        JIRA_BASE_URL: jiraMockUrl,
        JIRA_USER_EMAIL: 'service-account@example.org',
        JIRA_API_TOKEN: 'mock-token-not-a-secret',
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
