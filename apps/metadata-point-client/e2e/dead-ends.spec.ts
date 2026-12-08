import { test, expect } from '@playwright/test';

test('an address that leads nowhere says so, instead of a blank page', async ({ page }) => {
  await page.goto('/nonsense/page');

  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the catalogue' }).click();
  await expect(page).toHaveURL(/\/resources$/);
});

test('tells the person when their session has ended, and offers to sign in again', async ({
  page,
}) => {
  await page.goto('/resources');
  await expect(page.getByRole('heading', { name: 'Catalogue' })).toBeVisible();

  // The API stops accepting the token mid-session.
  await page.route('**/api/resources**', (route) =>
    route.fulfill({ status: 401, contentType: 'text/plain', body: 'token validation failed' }),
  );
  await page.reload();

  await expect(page.getByText('Your session has ended')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
});
