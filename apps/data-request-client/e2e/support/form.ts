import { expect, type Page } from '@playwright/test';

/** A yes/no question is a radio group named by its question. */
export async function answer(page: Page, question: RegExp | string, yes: boolean): Promise<void> {
  await page
    .getByRole('group', { name: question })
    .getByRole('radio', { name: yes ? 'Yes' : 'No' })
    .check();
}

export async function saveAndContinue(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save and continue' }).click();
}

/** Starts a request from a catalogue link, as a researcher arriving from the catalogue would. */
export async function startRequest(page: Page, dataset: string, title: string): Promise<string> {
  await page.goto(
    `/requests/new?dataset=${encodeURIComponent(dataset)}&title=${encodeURIComponent(title)}`,
  );
  await page.getByRole('button', { name: 'Start request' }).click();
  await page.waitForURL(/\/requests\/(?!new)[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Requestor' })).toBeVisible();
  return page.url().split('/').pop() ?? '';
}

/** Fills every section with valid answers, ending on the confirmation section, ready to submit. */
export async function fillEverything(page: Page, projectTitle: string): Promise<void> {
  await page.getByRole('radio', { name: 'As an individual (natural person)' }).check();
  await page.getByLabel('First name of the data requestor').fill('Ada');
  await page.getByLabel('Last name of the data requestor').fill('Lovelace');
  await page.getByLabel('Email address of the data requestor').fill('ada@example.org');
  await saveAndContinue(page);

  await page.getByLabel('Request title').fill(projectTitle);
  await page.getByRole('radio', { name: 'Scientific research' }).check();
  await page.getByLabel('Purpose of the project').fill('To study readmissions.');
  await page.getByLabel('Description of the dataset').fill('Admissions 2020 to 2025.');
  await page.getByRole('radio', { name: 'Anonymous data' }).check();
  await answer(page, /linked to data from other sources/, false);
  await saveAndContinue(page);

  await answer(page, /approval given by your institute/, true);
  await answer(page, /approval given by the local ethics committee/, false);
  await answer(page, /research proposal plan/, false);
  await answer(page, /data management plan/, false);
  await saveAndContinue(page);

  await answer(page, /Health-RI secure processing environment/, true);
  await saveAndContinue(page);

  await page
    .getByLabel('Describe the outcome measures and study parameters')
    .fill('Readmission within 30 days.');
  await page.getByRole('checkbox', { name: 'I agree with the terms and conditions' }).check();
  await page.getByRole('checkbox', { name: /confirm that the information/ }).check();
}
