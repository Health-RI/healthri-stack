import { test, expect } from '@playwright/test';

import { visitorAuthFile } from './support/auth-files';

test('shows a Product Owner who they are and the products they can write for', async ({ page }) => {
  await page.goto('/');

  // Confirms the session from auth.setup.ts carried over: GET /api/me and GET /api/products
  // both succeeded, so the Keycloak token's audience and role are accepted by the server.
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'PO Box' })).toBeVisible();
  await expect(page.getByText('img2catalog', { exact: true })).toBeVisible();
  await expect(page.getByText('fairdatapoint-client', { exact: true })).toBeVisible();
  await expect(page.getByText('Jira project FDP, board 176')).toBeVisible();
});

test.describe('without the product-owner role', () => {
  test.use({ storageState: visitorAuthFile });

  test('tells the person why there is nothing to do, and lists no products', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByText('PO Box is for Product Owners.')).toBeVisible();
    await expect(page.getByText('img2catalog', { exact: true })).toBeHidden();
  });
});
