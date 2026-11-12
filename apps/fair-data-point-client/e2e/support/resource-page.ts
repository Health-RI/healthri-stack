import type { Page } from '@playwright/test';

/** Shows the stored RDF document on a resource's page, which opens on its Overview tab. */
export async function openRdfTab(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'RDF', exact: true }).click();
}

/** Shows the schemas a resource is linked to, and the control to link another. */
export async function openSchemasTab(page: Page): Promise<void> {
  await page.getByRole('tab', { name: /^Schemas/ }).click();
}
