import { test as setup, expect, type Page } from '@playwright/test';

import { otherUserAuthFile, userAuthFile } from './support/auth-files';

async function logIn(page: Page, username: string): Promise<void> {
  // Every route is behind authGuard (see app.routes.ts), so visiting '/' triggers the guard's own
  // keycloak.login() immediately; there's no "Log in" button to click through first.
  await page.goto('/');

  await page.waitForURL(/\/realms\/healthri\/protocol\/openid-connect\/auth/);
  await page.locator('#username').fill(username);
  // The seeded realm users' passwords are their usernames (tools/docker/keycloak).
  await page.locator('#password').fill(username);
  await page.locator('#kc-login').click();
}

setup('log in as the seeded testuser', async ({ page }) => {
  await logIn(page, 'testuser');
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
  await page.context().storageState({ path: userAuthFile });
});

// A second person, who must not see the first one's requests.
setup('log in as the seeded otheruser', async ({ page }) => {
  await logIn(page, 'otheruser');
  await expect(page.getByText('otheruser', { exact: true })).toBeVisible();
  await page.context().storageState({ path: otherUserAuthFile });
});
