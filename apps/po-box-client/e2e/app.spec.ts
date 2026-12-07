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

test('lists the projects under their own heading, above the products', async ({ page }) => {
  await signIn(page);

  const projects = page.getByRole('heading', { name: 'Projects' });
  const products = page.getByRole('heading', { name: 'Products' });
  await expect(projects).toBeVisible();
  await expect(products).toBeVisible();
  // PO Box is a project (the Jira board is the project's, whatever repositories it is made of).
  const projectList = page
    .getByRole('list')
    .filter({ has: page.getByRole('link', { name: /PO Box/ }) });
  await expect(projectList.getByText('Jira project IMPL, board 41')).toBeVisible();
  // img2catalog is a product with a Jira project of its own.
  const productList = page
    .getByRole('list')
    .filter({ has: page.getByRole('link', { name: /img2catalog/ }) });
  await expect(productList.getByText('Jira project IMG, board 209')).toBeVisible();
  // Projects come first.
  const [projectsBox, productsBox] = await Promise.all([
    projects.boundingBox(),
    products.boundingBox(),
  ]);
  expect(projectsBox?.y).toBeLessThan(productsBox?.y ?? 0);
});

test('logging out ends the session', async ({ page }) => {
  await signIn(page);

  await page.getByRole('button', { name: 'Log out' }).click();

  await expect(page.getByRole('button', { name: 'Sign in with Atlassian' }).first()).toBeVisible();
  await expect(page.getByText('img2catalog', { exact: true })).toBeHidden();
});
