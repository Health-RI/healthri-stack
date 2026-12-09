import { readFile } from 'node:fs/promises';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { otherUserAuthFile } from './support/auth-files';
import { assignProvider } from './support/dataverse-mock';
import { answer, fillEverything, saveAndContinue, startRequest } from './support/form';

// What the mock stands for in place of Dataverse is shared by every spec and never reset, so each
// test names its own request.
const unique = (label: string) => `${label} ${crypto.randomUUID().slice(0, 8)}`;
// Known to the stand-in catalog in support/metadata-point-stub.mjs, which calls it "Cohort data".
const DATASET = 'https://metadata-point.example/datasets/cohort-1';

test('lands on the start page, signed in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'National health data request' })).toBeVisible();
  await expect(page.getByText('testuser', { exact: true })).toBeVisible();
});

test('names the dataset from the catalog and does nothing until asked', async ({ page }) => {
  await page.goto(`/requests/new?dataset=${encodeURIComponent(DATASET)}`);
  await expect(page.getByText('Cohort data')).toBeVisible();
  // Reloading must not start a second request: only the button does.
  await page.reload();
  await expect(page).toHaveURL(/\/requests\/new/);
});

test('a dataset the catalog does not know cannot be requested', async ({ page }) => {
  await page.goto(
    `/requests/new?dataset=${encodeURIComponent('https://metadata-point.example/datasets/nope')}`,
  );
  await expect(page.getByText('dataset not found in the catalog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start request' })).toBeHidden();
});

test('an address that matches nothing says so', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the start page' }).click();
  await expect(page.getByRole('heading', { name: 'National health data request' })).toBeVisible();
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
  await startRequest(page, DATASET);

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
  const id = await startRequest(page, DATASET);
  await page.getByLabel('First name of the data requestor').fill('Grace');
  await saveAndContinue(page);
  await expect(page.getByRole('heading', { level: 2, name: 'Project and dataset' })).toBeVisible();

  await page.goto(`/requests/${id}`);
  await expect(page.getByLabel('First name of the data requestor')).toHaveValue('Grace');
});

test('shows the problem beside the field and stays on the section when an answer is malformed', async ({
  page,
}) => {
  await startRequest(page, DATASET);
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
  await startRequest(page, DATASET);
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
  const id = await startRequest(page, DATASET);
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

const PLAN = Buffer.from('%PDF-1.7 the data management plan');

test('attaches a document, keeps it across a reload, and downloads it once submitted', async ({
  page,
}) => {
  const title = unique('With plan');
  const id = await startRequest(page, DATASET);
  await fillEverything(page, title);

  // Answering yes to the DMP question is what asks for the document.
  await page.getByRole('button', { name: /Approvals and plans/ }).click();
  await answer(page, /data management plan/, true);
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: PLAN });
  await expect(page.locator('.ui-file-upload__name')).toHaveText('plan.pdf');

  // It is attached on the server now, not just shown: a reload still has it.
  await page.goto(`/requests/${id}`);
  await page.getByRole('button', { name: /Approvals and plans/ }).click();
  await answer(page, /data management plan/, true);
  await expect(page.locator('.ui-file-upload__name')).toHaveText('plan.pdf');

  await page.getByRole('button', { name: /Confirmation/ }).click();
  await page.getByRole('button', { name: 'Submit request' }).click();
  await expect(page.getByText('Your request has been submitted')).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('plan.pdf');
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the path is where Playwright itself saved the download, not input.
  expect(await readFile(await download.path())).toEqual(PLAN);
});

test('does not send a document of a kind that is not accepted, and says why', async ({ page }) => {
  await startRequest(page, DATASET);
  await page.getByRole('button', { name: /Approvals and plans/ }).click();
  await answer(page, /data management plan/, true);

  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<h1>x</h1>') });
  await expect(page.getByText('That kind of file is not accepted')).toBeVisible();
  await expect(page.locator('.ui-file-upload__name')).toBeHidden();
});

test('removes an attached document', async ({ page }) => {
  await startRequest(page, DATASET);
  await page.getByRole('button', { name: /Approvals and plans/ }).click();
  await answer(page, /data management plan/, true);
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: PLAN });
  await expect(page.locator('.ui-file-upload__name')).toHaveText('plan.pdf');

  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.ui-file-upload__name')).toBeHidden();
});

test('a provider sees what is assigned to them, reads it without changing it, and talks with the requester', async ({
  page,
  browser,
  request,
}) => {
  const title = unique('Assigned');
  const unassigned = unique('Not assigned');
  const id = await startRequest(page, DATASET);
  await fillEverything(page, title);
  await page.getByRole('button', { name: 'Submit request' }).click();
  await expect(page.getByText('Your request has been submitted')).toBeVisible();
  // A second request of theirs that is never assigned to the provider.
  await startRequest(page, DATASET);
  await page.getByRole('button', { name: /Project and dataset/ }).click();
  await page.getByLabel('Request title').fill(unassigned);
  await saveAndContinue(page);
  await expect(page.getByRole('heading', { level: 2, name: 'Approvals and plans' })).toBeVisible();

  await asOtherUser(browser, async (provider) => {
    // The provider's contact exists once the server has seen them; then staff assign the request.
    await provider.goto('/assigned');
    await expect(provider.getByText('No request has been assigned to you yet')).toBeVisible();
    await assignProvider(request, id, 'otheruser');

    await provider.goto('/assigned');
    const row = provider.getByRole('row', { name: title });
    await expect(row).toBeVisible();
    await expect(provider.getByText(unassigned)).toBeHidden();

    // Read-only: the answers, no stepper, no way to submit.
    await row.getByRole('link').click();
    await expect(provider.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(provider.getByText('Readmission within 30 days.')).toBeVisible();
    await expect(provider.getByRole('button', { name: 'Submit request' })).toBeHidden();
    await expect(provider.getByRole('navigation', { name: 'Request progress' })).toBeHidden();

    await provider.getByLabel('Write a message').fill('Please also send the protocol.');
    await provider.getByRole('button', { name: 'Send' }).click();
    await expect(provider.getByText('Please also send the protocol.')).toBeVisible();
  });

  // The requester sees it, signed with the provider's name, and answers.
  await page.goto(`/requests/${id}`);
  await expect(page.getByText('Please also send the protocol.')).toBeVisible();
  await expect(page.locator('.comments__meta').first()).toContainText('otheruser');
  await page.getByLabel('Write a message').fill('Sent by email.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Sent by email.')).toBeVisible();
});
