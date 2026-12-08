import { test, expect } from '@playwright/test';
import { createReleasedSchema } from './support/api-client';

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
  await page.getByRole('button', { name: 'Create schema', exact: true }).click();
  await expect(page).toHaveURL(/\/schemas\/[0-9a-f-]+\/draft$/);
  await expect(page.getByRole('heading', { name: 'Edit draft' })).toBeVisible();
}

test('edits an open draft and persists the change', async ({ page }) => {
  const suffix = Date.now();
  await createSchemaAndLandOnItsDraft(page, `E2E Draft Schema ${suffix}`, 'DraftThing');

  const updatedLabel = `E2E Updated Draft ${suffix}`;
  await page.getByLabel('Label').fill(updatedLabel);
  // Waits for the actual PUT to resolve before reloading - clicking only dispatches the event,
  // it doesn't wait for the async save this triggers, and reloading before that save actually
  // reaches the server would just refetch the old, pre-save draft.
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().includes('/draft')),
    page.getByRole('button', { name: 'Save changes' }).click(),
  ]);
  expect(response.ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Edit draft' })).toBeVisible();

  // Reload to confirm the change actually persisted server-side, not just in local state.
  await page.reload();
  await expect(page.getByLabel('Label')).toHaveValue(updatedLabel);
});

// Discarding the draft of a schema that was never released removes the schema too (see
// schema-drafts.spec.ts); only a released schema is left to start a new draft on.
test('deletes the open draft of a released schema and returns to the empty create state', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const schema = await createReleasedSchema(
    request,
    `E2E Deletable Draft ${suffix}`,
    `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:DeletableThing .
`,
  );

  // A released schema has no draft yet; the form is prefilled from its current version.
  await page.goto(`/schemas/${schema.id}/draft`);
  await expect(page.getByRole('heading', { name: 'Start a draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Start draft' }).click();
  await expect(page.getByText('Draft opened.')).toBeVisible();

  await page.goto(`/schemas/${schema.id}/draft`);
  await expect(page.getByRole('heading', { name: 'Edit draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete draft' }).click();

  await expect(page.getByRole('heading', { name: 'Start a draft' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete draft' })).toHaveCount(0);
});
