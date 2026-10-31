import { test, expect } from '@playwright/test';

// Needs the real Keycloak from `docker compose up -d`: the seeded realm user's password is its
// username (tools/docker/keycloak).
test('signing in through Keycloak returns to the same page, signed in', async ({ page }) => {
  await page.goto('/services/fair-essentials');

  await page.getByRole('button', { name: 'Inloggen' }).click();
  await page.waitForURL(/\/realms\/healthri\/protocol\/openid-connect\/auth/);
  await page.locator('#username').fill('testuser');
  await page.locator('#password').fill('testuser');
  await page.locator('#kc-login').click();

  await expect(page).toHaveURL('/services/fair-essentials');
  await expect(page.getByRole('button', { name: 'testuser' })).toBeVisible();
});
