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
  await expect(page.getByText('FDP board', { exact: true })).toBeVisible();
});

test('lists the projects and the repositories side by side, each with a line saying what it is', async ({
  page,
}) => {
  await signIn(page);

  const projects = page.getByRole('heading', { name: 'Projects' });
  const repositories = page.getByRole('heading', { name: 'Repositories' });
  await expect(projects).toBeVisible();
  await expect(repositories).toBeVisible();
  // PO Box is a project (the board is the project's, whatever repositories it is made of).
  const projectList = page
    .getByRole('list')
    .filter({ has: page.getByRole('link', { name: /PO Box/ }) });
  await expect(projectList.getByText('IMPL board', { exact: true })).toBeVisible();
  await expect(projectList.getByText(/the chat that drafts Jira tickets/)).toBeVisible();
  // img2catalog is a repository whose tickets go to the IMG board or the IMPL board, by epic.
  const repositoryList = page
    .getByRole('list')
    .filter({ has: page.getByRole('link', { name: /img2catalog/ }) });
  await expect(repositoryList.getByText('IMG or IMPL board', { exact: true })).toBeVisible();
  await expect(repositoryList.getByText(/imaging data in XNAT/)).toBeVisible();
  // At desktop width the two groups are two columns, projects on the left, level with each other.
  const [projectsBox, repositoriesBox] = await Promise.all([
    projects.boundingBox(),
    repositories.boundingBox(),
  ]);
  expect(projectsBox?.x).toBeLessThan(repositoriesBox?.x ?? 0);
  expect(projectsBox?.y).toBe(repositoriesBox?.y);
});

test('logging out ends the session', async ({ page }) => {
  await signIn(page);

  await page.getByRole('button', { name: 'Log out' }).click();

  await expect(page.getByRole('button', { name: 'Sign in with Atlassian' }).first()).toBeVisible();
  await expect(page.getByText('img2catalog', { exact: true })).toBeHidden();
});
