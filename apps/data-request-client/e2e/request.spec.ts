import { test, expect, type Browser } from '@playwright/test';
import { otherUserAuthFile } from './support/auth-files';
import { fillEverything, saveAndContinue, startRequest } from './support/form';

// What the mock stands for in place of Dataverse is shared by every spec and never reset, so each
// test names its own request.
const unique = (label: string) => `${label} ${crypto.randomUUID().slice(0, 8)}`;
const DATASET = 'https://fdp.example/dataset/cohort-1';

test('lands on the start page, signed in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'National health data request' })).toBeVisible();
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
});

test('says which dataset a link is about and does nothing until asked', async ({ page }) => {
  await page.goto(`/requests/new?dataset=${encodeURIComponent(DATASET)}&title=Cohort%20data`);
  await expect(page.getByText('Cohort data')).toBeVisible();
  // Reloading must not start a second request: only the button does.
  await page.reload();
  await expect(page).toHaveURL(/\/requests\/new/);
});

test('a link without a dataset says where a request starts', async ({ page }) => {
  await page.goto('/requests/new');
  await expect(page.getByText('A request starts from a dataset')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start request' })).toBeHidden();
});

test('fills in a request section by section, submits it, and finds it submitted in the list', async ({
  page,
}) => {
  const title = unique('Readmissions');
  await startRequest(page, DATASET, 'Cohort data');

  await fillEverything(page, title);
  await page.getByRole('button', { name: 'Submit request' }).click();

  await expect(page.getByText('Your request has been submitted')).toBeVisible();
  // Read-only now: the summary replaces the form.
  await expect(page.getByRole('button', { name: 'Submit request' })).toBeHidden();
  await expect(page.getByText(title).first()).toBeVisible();
  await expect(page.getByText('Readmission within 30 days.')).toBeVisible();

  await page.getByRole('link', { name: 'Back to my requests' }).click();
  const row = page.getByRole('row', { name: title });
  await expect(row).toContainText('Submitted');
  await expect(row).toContainText('Cohort data');
});

test('keeps what was typed when leaving a section, and shows it again after a reload', async ({
  page,
}) => {
  const id = await startRequest(page, DATASET, 'Cohort data');
  await page.getByLabel('First name of the data requestor').fill('Grace');
  await saveAndContinue(page);
  await expect(page.getByRole('heading', { level: 2, name: 'Project and dataset' })).toBeVisible();

  await page.goto(`/requests/${id}`);
  await expect(page.getByLabel('First name of the data requestor')).toHaveValue('Grace');
});

test('shows the problem beside the field and stays on the section when an answer is malformed', async ({
  page,
}) => {
  await startRequest(page, DATASET, 'Cohort data');
  await page.getByLabel('Email address of the data requestor').fill('not-an-email');
  await saveAndContinue(page);

  await expect(page.getByText('Enter an email address like name@example.org.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Requestor' })).toBeVisible();
  await expect(page.getByLabel('Email address of the data requestor')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
});

test('refuses to submit an incomplete request, naming the sections that need work', async ({
  page,
}) => {
  await startRequest(page, DATASET, 'Cohort data');
  // Straight to the last section without filling anything in.
  await page.getByRole('button', { name: /Confirmation/ }).click();
  await page.getByRole('button', { name: 'Submit request' }).click();

  await expect(page.getByText('cannot be submitted yet')).toBeVisible();
  // It lands on the first section with a problem.
  await expect(page.getByRole('heading', { level: 2, name: 'Requestor' })).toBeVisible();
  await expect(page.getByText('This field is required.').first()).toBeVisible();
});

async function asOtherUser<T>(
  browser: Browser,
  use: (page: import('@playwright/test').Page) => Promise<T>,
) {
  const context = await browser.newContext({ storageState: otherUserAuthFile });
  try {
    return await use(await context.newPage());
  } finally {
    await context.close();
  }
}

test('someone else cannot open a request, and it is not in their list', async ({
  page,
  browser,
}) => {
  const title = unique('Private');
  const id = await startRequest(page, DATASET, 'Cohort data');
  await page.getByRole('button', { name: /Project and dataset/ }).click();
  await page.getByLabel('Request title').fill(title);
  await saveAndContinue(page);
  await expect(page.getByRole('heading', { level: 2, name: 'Approvals and plans' })).toBeVisible();

  await asOtherUser(browser, async (other) => {
    await other.goto(`/requests/${id}`);
    await expect(other.getByText('request not found')).toBeVisible();

    await other.goto('/requests');
    await expect(other.getByRole('heading', { name: 'My requests' })).toBeVisible();
    await expect(other.getByText(title)).toBeHidden();
  });
});
