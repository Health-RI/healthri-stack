import { test, expect } from '@playwright/test';

// A schema created through /schemas/create (milestone 4) always lands on its draft editor
// (milestone 6) with an open draft already in place - no separate fixture helper is needed to
// arrange one, unlike resources.spec.ts/schemas.spec.ts which predate this navigation.
async function createSchemaAndLandOnItsDraft(
  page: import('@playwright/test').Page,
  label: string,
  targetClass: string,
): Promise<void> {
  await page.goto('/schemas/create');
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('SHACL document').fill(`
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:${targetClass} .
`);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);
  await expect(page.getByRole('heading', { name: 'Edit draft' })).toBeVisible();
}

test('edits an open draft and persists the change', async ({ page }) => {
  const suffix = Date.now();
  await createSchemaAndLandOnItsDraft(page, `E2E Draft Schema ${suffix}`, 'DraftThing');

  const updatedLabel = `E2E Updated Draft ${suffix}`;
  await page.getByLabel('Label').fill(updatedLabel);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'Edit draft' })).toBeVisible();

  // Reload to confirm the change actually persisted server-side, not just in local state.
  await page.reload();
  await expect(page.getByLabel('Label')).toHaveValue(updatedLabel);
});

test('deletes the open draft and returns to the empty create state', async ({ page }) => {
  const suffix = Date.now();
  await createSchemaAndLandOnItsDraft(page, `E2E Deletable Draft ${suffix}`, 'DeletableThing');

  await page.getByRole('button', { name: 'Delete draft' }).click();

  await expect(page.getByRole('heading', { name: 'Start a new draft' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete draft' })).toHaveCount(0);
});
