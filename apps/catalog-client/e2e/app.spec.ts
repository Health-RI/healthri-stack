import { test, expect } from '@playwright/test';

test('shows Keycloak claims from the authenticated Rust API call', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByText('Signed in as testuser')).toBeVisible();

  await page.getByRole('button', { name: /Call .* API \/api\/me/ }).click();

  const claims = page.locator('pre');
  await expect(claims).toContainText('"preferred_username": "testuser"');
});
