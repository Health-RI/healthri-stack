import { test, expect } from '@playwright/test';

import { signIn } from './support/sign-in';

test('offers to sign in with Atlassian and lists nothing until someone has', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'PO Box' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with Atlassian' }).first()).toBeVisible();
  await expect(page.getByText('img2catalog', { exact: true })).toBeHidden();
});

test('shows who signed in and the products they can write for', async ({ page }) => {
  await signIn(page);

  // GET /api/me and GET /api/products both succeeded, so the session cookie carried over from the
  // API's origin to the client's calls.
  await expect(page.getByText('img2catalog', { exact: true })).toBeVisible();
  await expect(page.getByText('fairdatapoint-client', { exact: true })).toBeVisible();
  await expect(page.getByText('Jira project FDP, board 176')).toBeVisible();
});

test('logging out ends the session', async ({ page }) => {
  await signIn(page);

  await page.getByRole('button', { name: 'Log out' }).click();

  await expect(page.getByRole('button', { name: 'Sign in with Atlassian' }).first()).toBeVisible();
  await expect(page.getByText('img2catalog', { exact: true })).toBeHidden();
});
