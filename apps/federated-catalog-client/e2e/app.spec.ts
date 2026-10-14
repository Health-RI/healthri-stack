import { test, expect } from '@playwright/test';

test('shows the signed-in user and tells a non-admin they cannot manage sources', async ({
  page,
}) => {
  await page.goto('/');

  // '' redirects to 'sources' (see app.routes.ts); confirms the auth session from auth.setup.ts
  // carried over (GET /api/me succeeded) and the default route landed where expected.
  await expect(page).toHaveURL('/sources');
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
  await expect(page.getByText('Managing sources needs the admin role.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sources' })).toBeHidden();
});
