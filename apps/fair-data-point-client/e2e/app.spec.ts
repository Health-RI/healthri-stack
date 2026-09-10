import { test, expect } from '@playwright/test';

test('shows the authenticated user in the header and redirects to Schemas', async ({ page }) => {
  await page.goto('/');

  // '' redirects to 'schemas' (see app.routes.ts); confirms the auth session from auth.setup.ts
  // carried over (GET /api/me succeeded) and the default route landed where expected.
  await expect(page).toHaveURL('/schemas');
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Metadata schemas' })).toBeVisible();
});
