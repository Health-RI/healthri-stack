import { test as setup, expect, type Page } from '@playwright/test';

import { adminAuthFile, userAuthFile } from './support/auth-files';

async function logIn(page: Page, username: string): Promise<void> {
  // Every route is behind authGuard (see app.routes.ts), so visiting '/' - which redirects to
  // '/sources' - triggers the guard's own keycloak.login() immediately; there's no "Log in"
  // button to click through first, unlike an unguarded page.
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

// The seeded user with the realm's admin role, who may manage sources.
setup('log in as the seeded adminuser', async ({ page }) => {
  await logIn(page, 'adminuser');
  await expect(page.getByText('adminuser', { exact: true })).toBeVisible();
  await page.context().storageState({ path: adminAuthFile });
});
