import { test as setup, expect } from '@playwright/test';

const authFile = './e2e/.auth/user.json';

setup('log in as the seeded testuser', async ({ page }) => {
  // The front page ('/') is public, but the catalogue is behind authGuard (see app.routes.ts), so
  // visiting it triggers the guard's own keycloak.login() immediately; there's no "Log in"
  // button to click through first, unlike an unguarded page.
  await page.goto('/resources');

  await page.waitForURL(/\/realms\/healthri\/protocol\/openid-connect\/auth/);
  await page.locator('#username').fill('testuser');
  await page.locator('#password').fill('testuser');
  await page.locator('#kc-login').click();

  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
  await page.context().storageState({ path: authFile });
});
