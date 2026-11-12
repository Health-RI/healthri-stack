import type { Page } from '@playwright/test';

/** Shows the stored RDF document on a resource's page, which opens on its Overview tab. */
export async function openRdfTab(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'RDF', exact: true }).click();
}

/** Shows the schemas a resource is linked to, and the control to link another. */
export async function openSchemasTab(page: Page): Promise<void> {
  await page.getByRole('tab', { name: /^Schemas/ }).click();
}

/**
 * Unfolds a resource form's optional fields, which stay folded away while the form has required
 * ones to fill in first; a no-op when they are already open.
 */
export async function openOptionalFields(page: Page): Promise<void> {
  const optional = page.locator('details.resource-editor__optional');
  if ((await optional.getAttribute('open')) === null) {
    await optional.locator('summary').click();
  }
}
