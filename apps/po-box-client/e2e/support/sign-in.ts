import { expect, type Page } from '@playwright/test';

/**
 * Signs in the way a person does: from the home page, with Atlassian. The Atlassian stand-in's
 * consent screen approves at once as the seeded Jira user, so this ends back on the home page with
 * a PO Box session (and the Atlassian tokens the server keeps for it).
 */
export async function signIn(page: Page): Promise<void> {
  await page.goto('/');
  // The header and the page each offer it; either does the same.
  await page.getByRole('button', { name: 'Sign in with Atlassian' }).first().click();
  await expect(page.getByText('Test User', { exact: true })).toBeVisible();
}
