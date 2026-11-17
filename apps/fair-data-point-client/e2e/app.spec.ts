import { test, expect } from '@playwright/test';

test('shows the authenticated user in the header on the front page', async ({ page }) => {
  await page.goto('/');

  // Confirms the auth session from auth.setup.ts carried over (GET /api/me succeeded).
  await expect(page).toHaveURL('/');
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
});
