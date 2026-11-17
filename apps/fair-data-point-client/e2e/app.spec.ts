import { test, expect } from '@playwright/test';

test('shows the authenticated user in the header and lands on the catalogue', async ({ page }) => {
  await page.goto('/');

  // '' redirects to 'resources' (see app.routes.ts); confirms the auth session from auth.setup.ts
  // carried over (GET /api/me succeeded) and the default route landed where expected.
  await expect(page).toHaveURL('/resources');
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Catalogue' })).toBeVisible();
});
