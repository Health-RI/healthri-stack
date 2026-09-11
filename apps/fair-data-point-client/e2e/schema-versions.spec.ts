import { test, expect } from '@playwright/test';

test('shows a compatibility preview and releases the open draft as a new version', async ({
  page,
}) => {
  const suffix = Date.now();
  const label = `E2E Versioned Schema ${suffix}`;

  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:VersionedThing .
`);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);

  await page.getByRole('link', { name: 'View versions' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/versions$/);
  await expect(page.getByText('No versions have been released yet.')).toBeVisible();
  // The compatibility check is surfaced before a release is possible - a brand new draft has no
  // resources pinned to any prior version yet, so it trivially reports 0 of 0.
  await expect(
    page.getByText('existing resources would still conform if this draft were released now.'),
  ).toBeVisible();

  await page.getByLabel('New version').fill('1.0.0');
  await page.getByRole('button', { name: 'Release version' }).click();

  await expect(page.getByRole('cell', { name: '1.0.0' })).toBeVisible();
  await expect(page.getByText('No draft is currently open for this schema.')).toBeVisible();

  // Now shows up via schema-list/schema-detail, since it's a released version.
  await page.goto('/schemas');
  await expect(page.getByRole('link', { name: label, exact: true })).toBeVisible();
});
