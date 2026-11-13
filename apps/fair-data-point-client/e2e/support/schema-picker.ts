import type { Page } from '@playwright/test';

/**
 * Chooses a schema in an `fdp-schema-picker`: types its name into the picker's search, then picks
 * the match. The schemas are found by the server, one short page at a time, so a schema is reached
 * by searching for it, never by scrolling a list of every one.
 *
 * `pickerLabel` is the picker's visible label (e.g. `Schema(s)`); `schemaLabel` the schema's own.
 */
export async function chooseSchema(
  page: Page,
  pickerLabel: string,
  schemaLabel: string,
): Promise<void> {
  // exact: the picker's groups and chips carry the label as part of longer accessible names.
  await page.getByLabel(pickerLabel, { exact: true }).fill(schemaLabel);
  await page.getByRole('button', { name: `${schemaLabel} v`, pressed: false }).click();
}
