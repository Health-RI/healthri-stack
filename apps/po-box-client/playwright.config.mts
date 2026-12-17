import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4204';
const jiraMockUrl = 'http://localhost:8095';
const anthropicMockUrl = 'http://localhost:8096';
const githubMockUrl = 'http://localhost:8097';
// The OAuth app the Atlassian mock accepts and the server signs in with: both sides must match.
const atlassianClientId = 'po-box-mock-client';
const atlassianClientSecret = 'mock-secret-not-a-secret';
// The Jira custom field the server writes story points to; the e2e tests read the same field of
// the issue the Jira mock keeps (`e2e/support/mocks.ts`).
const storyPointsField = 'customfield_10016';

/**
 * See https://playwright.dev/docs/test-configuration.
 *
 * Generated as a .mts file so Node forces ESM regardless of workspace `type`.
 *
 * Needs only the compose Postgres running (`docker compose up -d --wait postgres`; the server keeps
 * its products and projects in the `po_box_e2e` database, which starts empty and is filled before
 * the specs by `tools/po-box-seed` through the server's API, see `globalSetup`). PO Box has no
 * login of its own, a person signs in with
 * Atlassian, so no Keycloak is involved. Playwright itself starts the paired Rust API, the
 * Atlassian/Jira, Anthropic and GitHub stand-ins it calls (`tools/jira-mock`, `tools/anthropic-mock`
 * and `tools/github-mock`; the Atlassian stand-in's consent screen approves at once, no real Jira
 * site is written to, no API key is spent and no repository is fetched) and the Angular dev
 * server below.
 */
export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './e2e' }),
  // After the webServers below are up: adds the products and projects the specs use.
  globalSetup: './e2e/support/seed-catalog.ts',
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
        JIRA_MOCK_CLIENT_ID: atlassianClientId,
        JIRA_MOCK_CLIENT_SECRET: atlassianClientSecret,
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
      command: 'cargo run -p github-mock',
      url: `${githubMockUrl}/__mock/requests`,
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        PORT: '8097',
        GITHUB_MOCK_FIXTURES: 'tools/github-mock/fixtures',
        GITHUB_MOCK_ARCHIVE_DELAY_MS: '0',
      },
    },
    {
      // The server runs the real, pinned Repomix over the archive the GitHub mock serves. The folder
      // it keeps its texts in is emptied first, so a text a test finds was built by this run and not
      // read back from an earlier one. (A server that is already running is reused as it is, and
      // then keeps what it has; stop it to start from nothing.)
      command:
        'pnpm nx run po-box-server:install-repomix && ' +
        `node -e "require('node:fs').rmSync('apps/po-box-server/.product-context-e2e', { recursive: true, force: true })" && ` +
        // The products are edited in the app and kept in the database, so the run starts from an
        // empty e2e database: the server creates the tables and starts without products.
        'docker compose exec -T postgres psql -U postgres -d po_box_e2e -v ON_ERROR_STOP=1 ' +
        '-c "DROP SCHEMA public CASCADE" -c "CREATE SCHEMA public AUTHORIZATION po_box" && ' +
        'cargo run -p po-box-server',
      url: 'http://localhost:8094/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        PORT: '8094',
        DATABASE_URL: 'postgres://po_box:po_box@localhost:5432/po_box_e2e',
        // The jira-mock's signed-in user, who may therefore edit the products in the e2e run.
        INITIAL_PRODUCT_EDITORS: 'acc-testuser',
        ALLOWED_GITHUB_ORGS: 'Health-RI,FairDataTeam,GenomicDataInfrastructure',
        DIFFICULTY_MATRIX_FILE: 'apps/po-box-server/difficulty-matrix.json',
        JIRA_STORY_POINTS_FIELD: storyPointsField,
        GITHUB_API_BASE_URL: githubMockUrl,
        GITHUB_ARCHIVE_BASE_URL: githubMockUrl,
        PRODUCT_CONTEXT_DIR: 'apps/po-box-server/.product-context-e2e',
        PRODUCT_CONTEXT_CHECK_SECS: '3600',
        NODE_BIN: 'node',
        REPOMIX_ENTRY: 'apps/po-box-server/repomix/node_modules/repomix/bin/repomix.cjs',
        ANTHROPIC_BASE_URL: anthropicMockUrl,
        ANTHROPIC_API_KEY: 'mock-key-not-a-secret',
        ANTHROPIC_MODEL: 'claude-sonnet-5-5',
        ANTHROPIC_EFFORT: 'medium',
        ANTHROPIC_MAX_TOKENS: '8000',
        JIRA_BASE_URL: jiraMockUrl,
        ATLASSIAN_AUTH_BASE_URL: jiraMockUrl,
        ATLASSIAN_API_BASE_URL: jiraMockUrl,
        ATLASSIAN_SCOPES: 'read:jira-work write:jira-work read:jira-user offline_access',
        ATLASSIAN_CLIENT_ID: atlassianClientId,
        ATLASSIAN_CLIENT_SECRET: atlassianClientSecret,
        ATLASSIAN_REDIRECT_URI: 'http://localhost:8094/oauth/atlassian/callback',
        PO_BOX_CLIENT_URL: 'http://localhost:4204',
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
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
