import { test, expect, type Page } from '@playwright/test';

import { assistantRequestCount, createdIssues } from './support/mocks';
import { visitorAuthFile } from './support/auth-files';

async function openProduct(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

async function say(page: Page, text: string): Promise<void> {
  await page.getByLabel('Your message').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
}

test('shows the empty templates, and the data-protection notice, before anything is drafted', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');

  await expect(page.getByText('No personal or patient data.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What a ticket looks like' })).toBeVisible();
  // Real templates from the server, not an example draft.
  await expect(page.getByText('Acceptance criteria', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'User story' }).click();
  await expect(page.getByText('Acceptance criteria', { exact: true })).toBeVisible();
});

test('turns a message into a draft, and says what still blocks creating it', async ({ page }) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'There is a bug in the dataset count');

  await expect(page.getByText('I drafted a bug.')).toBeVisible();
  const draft = page.getByRole('article');
  await expect(draft.getByText('Bug', { exact: true })).toBeVisible();
  await expect(draft.getByText('Reproduction steps')).toBeVisible();

  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await draft.getByRole('button', { name: 'Use this epic' }).click();
  // The assistant left a TBC, so creating is blocked and the field is named.
  await expect(draft.getByText('Actual behaviour still has a TBC')).toBeVisible();
  await expect(draft.getByRole('button', { name: 'Create ticket' })).toBeDisabled();
});

test('creates a complete ticket in Jira as the Product Owner, under the epic they confirmed', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await expect(draft.getByText('Suggested: IMPL-1')).toBeVisible();
  // Nothing is created by a suggestion: the person has to accept it.
  await expect(draft.getByRole('button', { name: 'Create ticket' })).toBeDisabled();
  expect(await createdIssues()).not.toContainEqual(
    expect.objectContaining({ summary: 'Move the catalogue to the new hosting' }),
  );

  await draft.getByRole('button', { name: 'Use this epic' }).click();
  await expect(draft.getByText('reported by Test User')).toBeVisible();
  await draft.getByRole('button', { name: 'Create ticket' }).click();

  const link = draft.getByRole('link', { name: /^IMPL-\d+$/ });
  await expect(link).toBeVisible();
  const key = (await link.textContent()) ?? '';

  const issue = (await createdIssues()).find((candidate) => candidate.key === key);
  expect(issue).toMatchObject({
    project: 'IMPL',
    issue_type: 'Task',
    summary: 'Move the catalogue to the new hosting',
    reporter_account_id: 'acc-testuser',
    parent: 'IMPL-1',
    labels: ['po-box'],
  });

  // A created draft cannot be created again, not even after a reload.
  await page.reload();
  await expect(page.getByRole('article').getByRole('link', { name: key })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create in Jira…' })).toBeHidden();
});

test('remembers the conversation in this browser until it is cleared', async ({ page }) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  await expect(page.getByRole('article')).toBeVisible();

  await page.reload();
  await expect(page.getByText('Move the catalogue to the new hosting').first()).toBeVisible();
  await expect(page.getByRole('article')).toBeVisible();

  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('button', { name: 'Clear them' }).click();
  await expect(page.getByRole('article')).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'What a ticket looks like' })).toBeVisible();
});

test('holds back a message that looks like personal data until the person confirms', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  const before = await assistantRequestCount();

  await say(page, 'Move the catalogue, ask jan@example.org about it');

  await expect(page.getByText('may contain an email address')).toBeVisible();
  await expect(page.getByText('nothing has been sent')).toBeVisible();
  // The words stay in the box to be edited, and nothing reached the assistant.
  await expect(page.getByLabel('Your message')).toHaveValue(
    'Move the catalogue, ask jan@example.org about it',
  );
  expect(await assistantRequestCount()).toBe(before);

  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.getByRole('article')).toBeVisible();
  expect(await assistantRequestCount()).toBe(before + 1);
});

test.describe('without the product-owner role', () => {
  test.use({ storageState: visitorAuthFile });

  test('is sent back to the home page, which explains why', async ({ page }) => {
    await page.goto('/products/img2catalog');

    await expect(page.getByText('PO Box is for Product Owners.')).toBeVisible();
    await expect(page.getByLabel('Your message')).toBeHidden();
  });
});
