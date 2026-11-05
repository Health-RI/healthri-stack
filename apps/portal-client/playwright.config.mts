import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:4203';

/**
 * See https://playwright.dev/docs/test-configuration.
 *
 * Generated as a .mts file so Node forces ESM regardless of workspace `type`.
 *
 * Requires `docker compose up -d` (Keycloak) running separately — the portal's pages are public,
 * but the client checks for an existing Keycloak session on every load. Playwright itself starts
 * the portal server and the Angular dev server below. The server holds no database: it serves the
 * committed content files.
 */
export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './e2e' }),
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'cargo run -p portal-server',
      url: 'http://localhost:8085/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: {
        KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/healthri',
        KEYCLOAK_AUDIENCE: 'portal-client',
        PORT: '8085',
        CONTENT_DIR: 'apps/portal-server/content',
      },
    },
    {
      command: 'npx nx serve portal-client',
      url: baseURL,
      reuseExistingServer: true,
      cwd: workspaceRoot,
    },
  ],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
