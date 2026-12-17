import { test, expect, type Page } from '@playwright/test';

import { signIn } from './support/sign-in';

// The tests change the products the server runs on, and the other files' tests read them, so each
// test here only ever adds an entry of its own and removes it again, and never touches one of the
// seeded ones. They run one after another, whatever the config's `fullyParallel` says.
test.describe.configure({ mode: 'default' });

const SCRATCH_NAME = 'E2E scratch repository';
const SCRATCH_ID = 'e2e-scratch';
const JIRA_NOTE =
  "Don't know a value, such as the Jira project key of a board? Ask the Implementation Team.";

/** Signs in as the seeded person, who may edit the products, and opens the edit screen from home. */
async function openCatalog(page: Page): Promise<void> {
  await signIn(page);
  await page.getByRole('link', { name: 'Edit the projects and repositories' }).click();
  await expect(
    page.getByRole('heading', { name: 'Projects and repositories', level: 1 }),
  ).toBeVisible();
}

async function startAddingRepository(page: Page): Promise<void> {
  await openCatalog(page);
  await page.getByRole('link', { name: 'Add a repository' }).click();
  await expect(page.getByRole('heading', { name: 'Add a repository', level: 1 })).toBeVisible();
}

/** Fills in a repository that the server accepts, apart from what a test then changes. */
async function fillScratch(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(SCRATCH_NAME);
  await page.getByRole('textbox', { name: 'Id', exact: true }).fill(SCRATCH_ID);
  await page
    .getByRole('textbox', { name: 'Summary', exact: true })
    .fill('A repository the e2e run adds and removes.');
  await page.getByRole('textbox', { name: 'Jira project key', exact: true }).fill('IMPL');
  await page
    .getByRole('textbox', { name: 'GitHub repository', exact: true })
    .fill('Health-RI/img2catalog');
  await page.getByRole('textbox', { name: 'Files to read', exact: true }).fill('README.md');
}

test('lists the projects and the repositories, each with a way to edit or remove it', async ({
  page,
}) => {
  await openCatalog(page);

  await expect(page.getByRole('heading', { name: 'Projects', level: 2 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Repositories', level: 2 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit img2catalog' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove img2catalog' })).toBeVisible();
  await expect(page.getByText('FDP board', { exact: true })).toBeVisible();
});

test('adds a repository, shows it in the menu, changes it, and removes it after a confirmation in the page', async ({
  page,
}) => {
  await startAddingRepository(page);
  await fillScratch(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByText(`Added ${SCRATCH_NAME}.`)).toBeVisible();
  await expect(page.getByRole('heading', { name: SCRATCH_NAME, level: 3 })).toBeVisible();

  // The menu everyone sees has it at once, with its board.
  await page.getByRole('link', { name: 'Home' }).click();
  const menuEntry = page.getByRole('link', { name: new RegExp(SCRATCH_NAME) });
  await expect(menuEntry).toContainText('IMPL board');

  // A second board, for a repository whose tickets can go to either: the page names both.
  await page.getByRole('link', { name: 'Edit the projects and repositories' }).click();
  await page.getByRole('link', { name: `Edit ${SCRATCH_NAME}` }).click();
  await expect(page.getByRole('textbox', { name: 'Id', exact: true })).toHaveValue(SCRATCH_ID);
  await page.getByRole('button', { name: 'Add a board' }).click();
  await page.getByRole('textbox', { name: 'Jira project key 2', exact: true }).fill('IMG');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(`Saved ${SCRATCH_NAME}.`)).toBeVisible();
  await expect(page.getByText('IMPL or IMG board', { exact: true })).toBeVisible();
  // The change is on record, by who made it and what they touched, never what it held.
  await expect(
    page.getByText(/Test User changed the boards of E2E scratch repository/).first(),
  ).toBeVisible();

  // Removing asks first, in the page, and says what it does and does not do.
  await page.getByRole('button', { name: `Remove ${SCRATCH_NAME}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`Remove ${SCRATCH_NAME}?`);
  await expect(dialog).toContainText(
    "Conversations stored in people's browsers for it will no longer open.",
  );
  await expect(dialog).toContainText('Tickets already created in Jira are not affected.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: SCRATCH_NAME, level: 3 })).toBeVisible();

  // Remove only works once the name is typed; the capitals and the spaces around it do not matter.
  await page.getByRole('button', { name: `Remove ${SCRATCH_NAME}` }).click();
  const confirm = dialog.getByRole('button', { name: `Remove ${SCRATCH_NAME}` });
  const typed = dialog.getByRole('textbox', { name: `Type ${SCRATCH_NAME} to confirm` });
  await expect(confirm).toBeDisabled();
  await typed.fill(SCRATCH_NAME.slice(0, -1));
  await expect(confirm).toBeDisabled();
  await typed.fill(`${SCRATCH_NAME.toLowerCase()} `);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText(`Removed ${SCRATCH_NAME}.`)).toBeVisible();
  await expect(page.getByRole('heading', { name: SCRATCH_NAME, level: 3 })).toBeHidden();
});

test('has a Save button at the bottom of the overview that goes to the home page', async ({
  page,
}) => {
  await openCatalog(page);

  const save = page.getByRole('link', { name: 'Save', exact: true });
  await expect(save).toBeVisible();
  // Bottom left: at the start edge, below the lists.
  const box = await save.boundingBox();
  const lastEntry = await page
    .getByRole('button', { name: /^Remove / })
    .last()
    .boundingBox();
  expect(box?.x).toBeLessThan(100);
  expect(box?.y).toBeGreaterThan(lastEntry?.y ?? Infinity);

  await save.click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'PO Box', level: 1 })).toBeVisible();
});

test('refuses an id that is taken, beside the id, and adds nothing', async ({ page }) => {
  await startAddingRepository(page);
  await fillScratch(page);
  await page.getByRole('textbox', { name: 'Id', exact: true }).fill('img2catalog');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(
    page.getByText('Another product or project already has the id img2catalog.'),
  ).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Id', exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: SCRATCH_NAME, level: 3 })).toBeHidden();
});

test('refuses a Jira project key that cannot be right and a board listed twice, and says whom to ask', async ({
  page,
}) => {
  await startAddingRepository(page);
  await fillScratch(page);
  await page.getByRole('textbox', { name: 'Jira project key', exact: true }).fill('impl');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // The server's message beside the input, not the hint that is always there.
  await expect(page.locator('.field-error')).toContainText(
    'The Jira project key is the short upper-case code',
  );
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toContainText(JIRA_NOTE);

  await page.getByRole('textbox', { name: 'Jira project key', exact: true }).fill('IMPL');
  await page.getByRole('button', { name: 'Add a board' }).click();
  await page.getByRole('textbox', { name: 'Jira project key 2', exact: true }).fill('IMPL');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByText('The board IMPL is listed more than once.')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toContainText(JIRA_NOTE);
});

test('shows how many characters are too many instead of cutting the text, and holds Save', async ({
  page,
}) => {
  await startAddingRepository(page);

  const summary = page.getByRole('textbox', { name: 'Summary', exact: true });
  await summary.fill('x'.repeat(600));

  await expect(summary).toHaveValue('x'.repeat(600));
  await expect(page.getByText('600 / 500 characters, 100 too many')).toBeVisible();
  await expect(page.getByText('600 characters, 100 more than the 500 allowed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  await summary.fill('x'.repeat(500));
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
});

test('asks before leaving a form with something typed and not saved, in the page', async ({
  page,
}) => {
  await startAddingRepository(page);
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Half done');

  await page.getByRole('button', { name: 'Cancel' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Leave without saving?');
  // Keep editing: still on the form, still typed.
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Half done');

  // Leave: back on the overview, nothing was added.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await dialog.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(
    page.getByRole('heading', { name: 'Projects and repositories', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Half done', level: 3 })).toBeHidden();
});

test('does not ask when nothing was typed', async ({ page }) => {
  await startAddingRepository(page);

  await page.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Projects and repositories', level: 1 }),
  ).toBeVisible();
});

test('refuses a repository that is not owner/name or is outside the allowed organisations', async ({
  page,
}) => {
  await startAddingRepository(page);
  await fillScratch(page);
  await page.getByRole('textbox', { name: 'GitHub repository', exact: true }).fill('img2catalog');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/is not a GitHub repository written owner\/name/)).toBeVisible();

  await page
    .getByRole('textbox', { name: 'GitHub repository', exact: true })
    .fill('Elsewhere/img2catalog');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/is not in an allowed GitHub organisation/)).toBeVisible();
});

test('shows a hint beside every input, and the form still fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startAddingRepository(page);

  await expect(page.getByText(/short lowercase name without spaces that no other/)).toBeVisible();
  await expect(page.getByText(/short upper-case code of the Jira project/)).toBeVisible();
  await expect(page.getByText(JIRA_NOTE)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflows).toBe(false);
});

test('refuses a save made from a copy someone else has changed since, keeps what was typed, and lets the person save over it', async ({
  page,
}) => {
  await startAddingRepository(page);
  await fillScratch(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(`Added ${SCRATCH_NAME}.`)).toBeVisible();

  // The first editor opens the entry and starts typing.
  await page.getByRole('link', { name: `Edit ${SCRATCH_NAME}` }).click();
  await expect(page.getByRole('textbox', { name: 'Id', exact: true })).toHaveValue(SCRATCH_ID);
  await page.getByRole('textbox', { name: 'Summary', exact: true }).fill('The first editor.');

  // A second editor (the same person in another tab will do) saves a change meanwhile.
  const other = await page.context().newPage();
  await other.goto('/catalog');
  await other.getByRole('link', { name: `Edit ${SCRATCH_NAME}` }).click();
  await other.getByRole('textbox', { name: 'Name', exact: true }).fill('Renamed by the other tab');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(other.getByText('Saved Renamed by the other tab.')).toBeVisible();
  await other.close();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/saved this entry on .*, after you opened it/)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Summary', exact: true })).toHaveValue(
    'The first editor.',
  );
  // The kind of an entry that exists is not up for change.
  await expect(page.getByRole('combobox', { name: 'Kind' })).toBeDisabled();

  // Saving over their change starts from the version that was read again, so it goes through.
  await page.getByRole('button', { name: 'Save over their change' }).click();
  await expect(page.getByText(`Saved ${SCRATCH_NAME}.`)).toBeVisible();

  // Clean up the scratch entry.
  await page.getByRole('button', { name: `Remove ${SCRATCH_NAME}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: `Type ${SCRATCH_NAME} to confirm` }).fill(SCRATCH_NAME);
  await dialog.getByRole('button', { name: `Remove ${SCRATCH_NAME}` }).click();
  await expect(page.getByText(`Removed ${SCRATCH_NAME}.`)).toBeVisible();
});
