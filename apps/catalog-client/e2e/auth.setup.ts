import { test as setup, expect } from '@playwright/test';

const authFile = './e2e/.auth/user.json';

setup('log in as the seeded testuser', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log in with Keycloak' }).click();

  await page.waitForURL(/\/realms\/healthri\/protocol\/openid-connect\/auth/);
  await page.locator('#username').fill('testuser');
  await page.locator('#password').fill('testuser');
  await page.locator('#kc-login').click();

  await expect(page.getByText('Signed in as testuser')).toBeVisible();
  await page.context().storageState({ path: authFile });
});
