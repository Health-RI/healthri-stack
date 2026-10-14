import { test, expect } from '@playwright/test';

test('lands on the search page, signed in', async ({ page }) => {
  await page.goto('/');

  // '' redirects to 'search' (see app.routes.ts); confirms the auth session from auth.setup.ts
  // carried over (GET /api/me succeeded) and the default route landed where expected.
  await expect(page).toHaveURL('/search');
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Search' })).toBeVisible();
});

test('tells a non-admin they cannot manage sources, and does not offer the link', async ({
  page,
}) => {
  await page.goto('/sources');

  await expect(page.getByText('Managing sources needs the admin role.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sources' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Search' })).toBeVisible();
});
