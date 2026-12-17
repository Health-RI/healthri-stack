import { test, expect, type Locator, type Page } from '@playwright/test';

import {
  assistantRequestCount,
  builtProductContext,
  githubRequests,
  createdIssues,
  repositoryHead,
  revokeAtlassianAccess,
} from './support/mocks';
import { signIn } from './support/sign-in';

// The tests share one signed-in person, and the server keeps that person's Atlassian sign-in in
// memory: one test signing out would pull it from under another that is running beside it. So the
// file's tests run one after another, whatever the config's `fullyParallel` says.
test.describe.configure({ mode: 'default' });

/**
 * Signs in and opens a product or project from the menu. `link` is how its menu link is named when
 * `name` alone is not enough: the header's "PO Box" link also has that name.
 */
async function openProduct(page: Page, name: string, link: string | RegExp = name): Promise<void> {
  await signIn(page);
  await page.getByRole('link', { name: link }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

async function say(page: Page, text: string): Promise<void> {
  await page.getByLabel('Your message').fill(text);
  // Exact: the clarifying questions have a "Send answers" button of their own.
  await page.getByRole('button', { name: 'Send', exact: true }).click();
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
  // A story can touch several repositories, so the template asks for them, after the context.
  const labels = (await page.getByRole('term').allTextContents()).map((label) => label.trim());
  const context = labels.indexOf('Context');
  expect(labels[context + 1]).toBe('Affected Repositories');
  expect(labels[context + 2]).toBe('Acceptance criteria');
});

test('turns a message into a draft, and says what still blocks creating it', async ({ page }) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'There is a bug in the dataset count');

  await expect(page.getByText('I drafted a bug.')).toBeVisible();
  const draft = page.getByRole('article');
  await expect(draft.getByText('Bug', { exact: true })).toBeVisible();
  await expect(draft.getByText('Reproduction steps')).toBeVisible();

  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await draft.getByRole('button', { name: 'Use IMG-1', exact: true }).click();
  // The assistant left a TBC, so creating is blocked and the field is named.
  await expect(
    draft.getByRole('list', { name: 'Still to fix' }).getByText('Actual behaviour still has a TBC'),
  ).toBeVisible();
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
  await expect(draft.getByText('Suggested: IMG-1')).toBeVisible();
  // Nothing is created by a suggestion: the person has to accept it.
  await expect(draft.getByRole('button', { name: 'Create ticket' })).toBeDisabled();
  expect(await createdIssues()).not.toContainEqual(
    expect.objectContaining({ summary: 'Move the catalogue to the new hosting' }),
  );

  await draft.getByRole('button', { name: 'Use IMG-1', exact: true }).click();
  await expect(draft.getByText('reported by Test User')).toBeVisible();
  await draft.getByRole('button', { name: 'Create ticket' }).click();

  const link = draft.getByRole('link', { name: /^IMG-\d+$/ });
  await expect(link).toBeVisible();
  const key = (await link.textContent()) ?? '';

  const issue = (await createdIssues()).find((candidate) => candidate.key === key);
  expect(issue).toMatchObject({
    project: 'IMG',
    issue_type: 'Task',
    summary: 'Move the catalogue to the new hosting',
    reporter_account_id: 'acc-testuser',
    parent: 'IMG-1',
    labels: ['po-box'],
  });

  // A created draft cannot be created again, not even after a reload.
  await page.reload();
  await expect(page.getByRole('article').getByRole('link', { name: key })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create in Jira…' })).toBeHidden();
});

test('a draft flagged "To be refined with Implementation Team" keeps the flag through an edit and a reload, and reaches Jira with the ToBeRefined label', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  const flag = draft.getByRole('checkbox', { name: 'To be refined with Implementation Team' });
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  // It sits in the create step, above the epic, unchecked by default.
  await expect(flag).toBeHidden();
  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await expect(flag).not.toBeChecked();
  await flag.check();

  // Saving an edit does not clear it, and the flag is part of the draft the browser keeps.
  await draft.getByRole('button', { name: /^Edit / }).click();
  await draft.getByRole('button', { name: 'Save' }).click();
  await expect(flag).toBeChecked();
  await page.reload();
  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await expect(flag).toBeChecked();

  await draft.getByRole('button', { name: 'Use IMG-1', exact: true }).click();
  await expect(draft.getByText('Labels: po-box, ToBeRefined')).toBeVisible();
  await draft.getByRole('button', { name: 'Create ticket' }).click();

  const link = draft.getByRole('link', { name: /^IMG-\d+$/ });
  await expect(link).toBeVisible();
  const key = (await link.textContent()) ?? '';
  const issue = (await createdIssues()).find((candidate) => candidate.key === key);
  expect(issue).toMatchObject({ labels: ['po-box', 'ToBeRefined'] });
});

test('suggests story points for a story, lets the person change them, and sends them to the Jira story-points field', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  await say(page, 'As a data steward I want to see my draft records so that I know what to finish');
  await expect(page.getByRole('article')).toHaveCount(2);

  // A task carries no points, so it has no picker.
  const task = page.getByRole('article', { name: /^Task:/ });
  await expect(task.getByLabel('Story points', { exact: true })).toBeHidden();

  // The assistant suggests a value from the matrix, with its reason, and the picker shows both.
  const story = page.getByRole('article', { name: /^User story:/ });
  const points = story.getByLabel('Story points', { exact: true });
  await expect(points).toHaveValue('5');
  await expect(points.locator('option:checked')).toHaveText('5');
  await expect(story.getByText('It touches the list page and the record store.')).toBeVisible();

  // The picker shows only numbers; the info icon says what each stands for, and that the times
  // take AI usage into account.
  await story.getByRole('button', { name: 'What the story points mean' }).click();
  const info = story.getByRole('table', { name: 'What a story point stands for' });
  await expect(info.getByRole('row', { name: '5 2 days' })).toBeVisible();
  await expect(story.getByText('takes the use of AI into account')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(info).toBeHidden();

  // The person's choice replaces the suggestion, and survives a reload.
  await points.selectOption({ label: '7' });
  await expect(points).toHaveValue('7');
  await expect(story.getByText('It touches the list page and the record store.')).toBeHidden();
  await page.reload();
  await expect(story.getByLabel('Story points', { exact: true })).toHaveValue('7');

  await story.getByRole('button', { name: 'Create in Jira…' }).click();
  await story.getByRole('button', { name: 'Use IMG-1', exact: true }).click();
  await expect(story.getByText('Story points: 7')).toBeVisible();
  await story.getByRole('button', { name: 'Create ticket' }).click();
  const link = story.getByRole('link', { name: /^IMG-\d+$/ });
  await expect(link).toBeVisible();
  const key = (await link.textContent()) ?? '';

  const issue = (await createdIssues()).find((candidate) => candidate.key === key);
  expect(issue).toMatchObject({ issue_type: 'Story', custom_fields: { customfield_10016: 7 } });
});

test('creates several tickets from one conversation, each as its own ticket', async ({ page }) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  await expect(page.getByRole('article')).toHaveCount(1);
  await say(page, 'As a data steward I want to see my draft records so that I know what to finish');
  await expect(page.getByRole('article')).toHaveCount(2);

  const created: string[] = [];
  for (const name of [/^Task:/, /^User story:/]) {
    const draft = page.getByRole('article', { name });
    await draft.getByRole('button', { name: 'Create in Jira…' }).click();
    await draft.getByRole('button', { name: 'Use IMG-1', exact: true }).click();
    await draft.getByRole('button', { name: 'Create ticket' }).click();
    const link = draft.getByRole('link', { name: /^IMG-\d+$/ });
    await expect(link).toBeVisible();
    created.push((await link.textContent()) ?? '');
  }

  // Two different tickets, one per draft, of the type each draft was.
  expect(new Set(created).size).toBe(2);
  const issues = await createdIssues();
  expect(issues.find((issue) => issue.key === created[0])).toMatchObject({ issue_type: 'Task' });
  expect(issues.find((issue) => issue.key === created[1])).toMatchObject({ issue_type: 'Story' });
});

test('a discarded draft can be put back with Undo, where it was', async ({ page }) => {
  await openProduct(page, 'img2catalog');
  await say(page, '1. Move the catalogue\n2. Story: as a steward I want my drafts');
  await expect(page.getByRole('article')).toHaveCount(2);

  await page
    .getByRole('article', { name: /^Task:/ })
    .getByRole('button', { name: 'Discard this draft' })
    .click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByText('Discarded “Move the catalogue”.', { exact: true })).toBeVisible();
  // Screen readers hear it through a live region that was already in the page.
  await expect(page.getByRole('status').filter({ hasText: 'Undo is available' })).toContainText(
    'Discarded “Move the catalogue”.',
  );

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').first()).toHaveAccessibleName(/^Task:/);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Undo is available' })).toHaveCount(0);
});

test('offers the epics of every board of the product, and the epic chosen decides the board the ticket is created on', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  // img2catalog's tickets go to the IMG board or the IMPL board, and the page says so.
  await expect(
    page.getByText('Tickets go to the IMG or IMPL board, depending on the epic you choose.'),
  ).toBeVisible();
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  // An epic of each board is on offer.
  const search = draft.getByLabel("Search the product's open epics");
  await search.fill('Metadata automation');
  await expect(draft.getByRole('button', { name: /^IMG-1/ })).toBeVisible();
  await expect(draft.getByRole('button', { name: /^IMPL-1/ })).toBeVisible();
  await draft.getByRole('button', { name: /^IMPL-1/ }).click();
  await expect(draft.getByText('on the IMPL board')).toBeVisible();
  await draft.getByRole('button', { name: 'Create ticket' }).click();

  const link = draft.getByRole('link', { name: /^IMPL-\d+$/ });
  await expect(link).toBeVisible();
  const key = (await link.textContent()) ?? '';
  expect((await createdIssues()).find((candidate) => candidate.key === key)).toMatchObject({
    project: 'IMPL',
    parent: 'IMPL-1',
  });
});

test('creating a ticket sends along what the conversation cost in model tokens', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await draft.getByRole('button', { name: /^IMPL-1/ }).click();
  const request = page.waitForRequest(
    (candidate) => candidate.method() === 'POST' && candidate.url().endsWith('/api/tickets'),
  );
  await draft.getByRole('button', { name: 'Create ticket' }).click();

  // The mock model reports 1,200 input and 300 output tokens for every call: the reply that made
  // the draft and the epic suggestion are both counted towards it.
  const usage = ((await request).postDataJSON() as { usage: Record<string, number> }).usage;
  expect(usage.input_tokens).toBeGreaterThanOrEqual(2400);
  expect(usage.output_tokens).toBeGreaterThanOrEqual(600);
  await expect(draft.getByRole('link', { name: /^IMPL-\d+$/ })).toBeVisible();
});

test('the epic step chooses a single match on Enter, can be cancelled, and offers the epic used last', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, '1. Move the catalogue\n2. Tidy the README');
  const first = page.getByRole('article', { name: /Move the catalogue/ });
  const second = page.getByRole('article', { name: /Tidy the README/ });

  // Not the suggestion (IMG-1): searched for and chosen with Enter, as there is only one match.
  // The summary "XNAT to FAIR Data Point" exists on both of img2catalog's boards (IMG and IMPL), so
  // the key is what singles it out.
  await first.getByRole('button', { name: 'Create in Jira…' }).click();
  const search = first.getByLabel("Search the product's open epics");
  await search.fill('IMG-2');
  await expect(first.getByText('Press Enter to choose IMG-2.')).toBeVisible();
  await search.press('Enter');
  await expect(first.getByText('under IMG-2')).toBeVisible();
  await first.getByRole('button', { name: 'Create ticket' }).click();
  await expect(first.getByRole('link', { name: /^IMG-\d+$/ })).toBeVisible();

  await second.getByRole('button', { name: 'Create in Jira…' }).click();
  await expect(second.getByText('Used last: IMG-2')).toBeVisible();
  await second.getByRole('button', { name: 'Cancel' }).click();
  await expect(second.getByRole('button', { name: 'Create ticket' })).toBeHidden();
  await expect(second.getByRole('button', { name: 'Create in Jira…' })).toBeVisible();
});

test('an optional field left empty reaches Jira as "Not needed.", as the card shows it', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'The dataset count is wrong in the catalogue');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Not needed').first()).toBeVisible();
  // Fill in what the bug still marks as unknown, so it can be created.
  await say(page, 'The catalogue says 12 and the front-end says 14');
  await expect(draft.getByText('The catalogue says 12')).toBeVisible();

  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await draft.getByRole('button', { name: 'Use IMG-1', exact: true }).click();
  await draft.getByRole('button', { name: 'Create ticket' }).click();
  const link = draft.getByRole('link', { name: /^IMG-\d+$/ });
  await expect(link).toBeVisible();

  const key = (await link.textContent()) ?? '';
  const issue = (await createdIssues()).find((candidate) => candidate.key === key);
  const description = JSON.stringify(issue?.description);
  expect(description).toContain('Possible solution');
  expect(description).toContain('Not needed.');
});

test('the overview says which drafts are ready and why not, jumps to one, and folds what is in Jira', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, '1. Move the catalogue\n2. The count is wrong in the catalogue');
  const overview = page.getByRole('navigation', { name: 'Overview' });
  await expect(overview.getByText('1 ready to create · 1 not ready yet · 0 in Jira')).toBeVisible();
  await expect(overview.getByText('Not ready: Actual behaviour still has a TBC')).toBeVisible();

  // The card says the same before the person opens the create step.
  const bug = page.getByRole('article', { name: /^Bug:/ });
  await expect(bug.getByText('Not ready yet:')).toBeVisible();
  await overview.getByRole('button', { name: /The count is wrong/ }).click();
  await expect(page.locator('pob-draft-card').nth(1)).toBeFocused();

  const task = page.getByRole('article', { name: /^Task:/ });
  await expect(task.getByText('Ready to create')).toBeVisible();
  await task.getByRole('button', { name: 'Create in Jira…' }).click();
  await task.getByRole('button', { name: 'Use IMG-1', exact: true }).click();
  await task.getByRole('button', { name: 'Create ticket' }).click();
  const link = task.getByRole('link', { name: /^IMG-\d+$/ });
  await expect(link).toBeVisible();
  const key = (await link.textContent()) ?? '';

  await expect(overview.getByText(`In Jira as ${key}`)).toBeVisible();
  await expect(overview.getByText('0 ready to create · 1 not ready yet · 1 in Jira')).toBeVisible();
  // What was sent is folded away, and can be shown again.
  await expect(task.getByText('Agree the approach')).toBeHidden();
  const show = task.getByRole('button', { name: 'Show what was sent to Jira' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await show.click();
  await expect(task.getByText('Agree the approach')).toBeVisible();
  await expect(task.getByRole('button', { name: 'Hide what was sent' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
});

test('says when readiness could not be checked, and checks again on Retry', async ({ page }) => {
  // The first readiness check fails; the retry reaches the real server.
  await page.route('**/api/drafts/check', (route) => route.fulfill({ status: 502 }), {
    times: 1,
  });
  await openProduct(page, 'img2catalog');
  await say(page, '1. Move the catalogue\n2. The count is wrong in the catalogue');
  const overview = page.getByRole('navigation', { name: 'Overview' });
  const task = page.getByRole('article', { name: /^Task:/ });

  await expect(overview.getByText("Couldn't check whether the drafts are ready.")).toBeVisible();
  await expect(task.getByText("Couldn't check whether it is ready.")).toBeVisible();
  await expect(task.getByText('Ready to create')).toBeHidden();

  await task.getByRole('button', { name: 'Retry' }).click();
  await expect(overview.getByText('1 ready to create · 1 not ready yet · 0 in Jira')).toBeVisible();
  await expect(task.getByText('Ready to create')).toBeVisible();
});

test('asks to sign in on the way to a product, comes back to it, and says so once', async ({
  page,
}) => {
  await page.goto('/products/img2catalog');

  // Not signed in: the guard sends the browser through Atlassian and back to the same page.
  await expect(page.getByRole('heading', { name: 'img2catalog', level: 1 })).toBeVisible();
  await expect(page.getByText('You are signed in with Atlassian.')).toBeVisible();
  await expect(page.getByText('Test User', { exact: true })).toBeVisible();
  // The outcome is taken out of the address, so a reload does not announce it again.
  await expect(page).not.toHaveURL(/jira=/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'img2catalog', level: 1 })).toBeVisible();
  await expect(page.getByText('You are signed in with Atlassian.')).toBeHidden();
});

test('asks to sign in again when the Atlassian sign-in ends, and comes back to the draft', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  // The person removes the app from their Atlassian account while PO Box is open.
  await revokeAtlassianAccess();
  await draft.getByRole('button', { name: 'Create in Jira…' }).click();
  await expect(draft.getByText('Sign in with Atlassian again')).toBeVisible();
  await expect(draft.getByRole('button', { name: 'Create ticket' })).toBeHidden();

  await draft.getByRole('button', { name: 'Sign in with Atlassian' }).click();
  await expect(page.getByText('You are signed in with Atlassian.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'img2catalog', level: 1 })).toBeVisible();
  await expect(page.getByRole('article').getByText('Agree the approach')).toBeVisible();
});

/**
 * What the server does after the hosting stopped it while idle: it forgot every session, so the
 * browser's cookie names a session nobody holds and the next call is a 401.
 */
async function endSession(page: Page): Promise<void> {
  await page.context().clearCookies({ name: 'pob_session' });
}

test('keeps a message when the session has ended, and sends it after signing in again', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  const message = 'Move the catalogue to the new hosting';
  await page.getByLabel('Your message').fill(message);
  await endSession(page);
  const requestsBefore = await assistantRequestCount();

  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Your session has ended' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Your message was kept')).toBeVisible();
  // Nothing reached the assistant and nothing was lost.
  expect(await assistantRequestCount()).toBe(requestsBefore);

  await dialog.getByRole('button', { name: 'Sign in with Atlassian' }).click();

  // Back on the product, the kept message was sent without typing it again, once.
  await expect(page.getByText('I drafted a task.')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(1);
  // One message and its reply: sending it again did not add a second copy of the message.
  // Only the list's own items: a reply holds a nested list of the drafts it changed.
  await expect(page.getByRole('list', { name: 'Messages' }).locator(':scope > li')).toHaveCount(2);
  await expect(page.getByLabel('Your message')).toHaveValue('');
  await expect.poll(() => assistantRequestCount()).toBe(requestsBefore + 1);
});

test('keeps what is in the box when the person closes the sign-in dialog and signs in later', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await page.getByLabel('Your message').fill('Move the catalogue to the new hosting');
  await endSession(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Your session has ended' });
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(dialog).toBeHidden();
  // The page still says what happened, and the words are still in the box.
  await expect(page.getByText('Your message is kept')).toBeVisible();
  await expect(page.getByLabel('Your message')).toHaveValue(
    'Move the catalogue to the new hosting',
  );

  // The person writes something else meanwhile, then reloads: the guard sends them to sign in.
  await page.getByLabel('Your message').fill('Something else, not sent yet');
  await page.reload();

  // The message that was sent is sent for them; what they were typing is still in the box.
  await expect(page.getByText('I drafted a task.')).toBeVisible();
  await expect(page.getByLabel('Your message')).toHaveValue('Something else, not sent yet');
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
  await expect.poll(() => assistantRequestCount()).toBe(before + 1);
});

test('edits a draft by hand, keeps the edit, and gives the assistant the edited text', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  await draft.getByRole('button', { name: /^Edit / }).click();
  await draft.getByLabel('Title').fill('Move the catalogue to the new host');
  await draft.getByLabel('Context').fill('Needed before the March release.');

  // Nothing is sent while the edit is open: the assistant must work from the saved draft.
  await page.getByLabel('Your message').fill('Also write that down');
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  await expect(page.getByText('Save or cancel the edit before sending a message')).toBeVisible();

  await draft.getByRole('button', { name: 'Save' }).click();
  await expect(
    draft.getByRole('heading', { name: 'Move the catalogue to the new host' }),
  ).toBeVisible();
  await expect(draft.getByText('Needed before the March release.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();

  // The edit survives a reload, like the rest of the conversation.
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Move the catalogue to the new host' }),
  ).toBeVisible();

  // The next message carries the person's version of the draft, not the assistant's.
  const request = page.waitForRequest(
    (candidate) => candidate.url().endsWith('/api/chat') && candidate.method() === 'POST',
  );
  await say(page, 'Also write that down');
  const sent = (await request).postDataJSON() as {
    drafts: { title: string; fields: { key: string; text: string }[] }[];
  };
  expect(sent.drafts[0].title).toBe('Move the catalogue to the new host');
  expect(sent.drafts[0].fields.find((f) => f.key === 'context')?.text).toBe(
    'Needed before the March release.',
  );
});

test('cancelling an edit leaves the draft as it was and lets the person send again', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  await draft.getByRole('button', { name: /^Edit / }).click();
  await draft.getByLabel('Title').fill('Something else entirely');
  await draft.getByRole('button', { name: 'Cancel' }).click();

  await expect(
    draft.getByRole('heading', { name: 'Move the catalogue to the new hosting' }),
  ).toBeVisible();
  await expect(draft.getByText('Something else entirely')).toBeHidden();
  await page.getByLabel('Your message').fill('Go on');
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();
});

test('will not save a draft without a title', async ({ page }) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();

  await draft.getByRole('button', { name: /^Edit / }).click();
  await draft.getByLabel('Title').fill('   ');

  await expect(draft.getByText('The ticket needs a title')).toBeVisible();
  await expect(draft.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('holds back personal data the person typed into a draft until they confirm', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();
  const before = await assistantRequestCount();

  await draft.getByRole('button', { name: /^Edit / }).click();
  await draft.getByLabel('Context').fill('Ask jan@example.org to check the count.');
  await draft.getByRole('button', { name: 'Save' }).click();
  await say(page, 'Go on');

  // The draft, not the message, is what was flagged, and nothing reached the assistant.
  await expect(page.getByText('A draft may contain an email address')).toBeVisible();
  await expect(page.getByText('nothing has been sent')).toBeVisible();
  expect(await assistantRequestCount()).toBe(before);

  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.getByText('nothing has been sent')).toBeHidden();
  await expect.poll(() => assistantRequestCount()).toBe(before + 1);
});

test('the personal-data warning takes the person to the draft that holds the data', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'Move the catalogue to the new hosting');
  const draft = page.getByRole('article');
  await expect(draft.getByText('Agree the approach')).toBeVisible();
  const before = await assistantRequestCount();
  await draft.getByRole('button', { name: /^Edit / }).click();
  await draft.getByLabel('Context').fill('Ask jan@example.org to check the count.');
  await draft.getByRole('button', { name: 'Save' }).click();
  await say(page, 'Go on');
  await expect(page.getByText('A draft may contain an email address')).toBeVisible();

  await page.getByRole('button', { name: 'Edit the draft' }).click();

  // The warning is gone and the draft that holds the data is open, with that text in it.
  await expect(page.getByText('nothing has been sent')).toBeHidden();
  await expect(draft.getByLabel('Context')).toHaveValue('Ask jan@example.org to check the count.');
  await expect(page.getByText('You are editing a draft')).toBeVisible();

  // Fixing it is all it takes: the next message goes through without a warning.
  await draft.getByLabel('Context').fill('Ask the data steward to check the count.');
  await draft.getByRole('button', { name: 'Save' }).click();
  await say(page, 'Go on');
  await expect(page.getByText('may contain')).toBeHidden();
  await expect.poll(() => assistantRequestCount()).toBe(before + 1);
});

test('says it is building context and holds the first message until the product text is ready', async ({
  page,
}) => {
  // The server answers "building" once, as it does when the repository changed and the text is
  // being made, and "ready" after. The real server's answer is exercised by every other test here
  // (they cannot send before it says ready); this one pins what the person sees in between.
  let asked = 0;
  await page.route('**/api/products/*/context/prepare', async (route) => {
    asked += 1;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ state: asked === 1 ? 'building' : 'ready' }),
    });
  });
  const chatRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/chat')) {
      chatRequests.push(request.url());
    }
  });

  await openProduct(page, 'img2catalog');

  const note = page.getByText('Building context for img2catalog…');
  await expect(note).toBeVisible();
  // Typing is fine; sending is not, so no message is answered from the old text.
  await page.getByLabel('Your message').fill('There is a bug in the dataset count');
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  expect(chatRequests).toEqual([]);

  // The client asks again after a short wait, is told it is ready, and lets the message through.
  await expect(note).toBeHidden({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('I drafted a bug.')).toBeVisible();
  expect(asked).toBe(2);
});

test('builds what the assistant knows of a product from its repository, with the real Repomix', async ({
  page,
}) => {
  // Opening a chat is what makes the server check the repository and build the text; a build that
  // fails is only logged (the chat goes on without it), so this looks at what the build left.
  await openProduct(page, 'img2catalog');

  await expect
    .poll(async () => (await builtProductContext('img2catalog')).text, { timeout: 60_000 })
    .toContain('## Source code (compressed)');
  const built = await builtProductContext('img2catalog');
  // The listed files, whole, and the outline of the source Repomix made from the unpacked archive.
  expect(built.text).toContain('## README.md');
  expect(built.text).toContain('img2catalog (fixture)');
  expect(built.text).toContain('src/img2catalog/catalog.py');
  // Tests and docs are not the product's source: Repomix's skip rules left them out.
  expect(built.text).not.toContain('test_catalog.py');
  expect(built.text).not.toContain('docs/usage.py');
  // The commit it was built from is the one the repository is at, so the next chat finds it current.
  const head = await repositoryHead('Health-RI/img2catalog');
  expect(built.record?.commit).toBe(head);
  // It was built by this run's server, from a download, and not left over from an earlier run.
  expect(await githubRequests()).toContain(`archive:Health-RI/img2catalog@${head}`);
});

test('never reads a repository that is only named, so none of its code reaches the assistant', async ({
  page,
}) => {
  await openProduct(page, 'PO Box', /^PO Box .*IMPL board/);
  await say(page, 'Move the catalogue to the new hosting');
  await expect(page.getByRole('article')).toHaveCount(1);

  // PO Box's repository is private and set to `read: false`: the server never asks GitHub about it.
  expect((await githubRequests()).filter((request) => request.includes('healthri-stack'))).toEqual(
    [],
  );
  expect((await builtProductContext('po-box--healthri-stack')).text).toBeNull();
});

test('says a story is not ready when it names a repository the project does not have', async ({
  page,
}) => {
  await openProduct(page, 'PO Box', /^PO Box .*IMPL board/);

  // The assistant stand-in names Health-RI/img2catalog, which is not one of PO Box's repositories.
  await say(page, 'As a data steward I want to see my draft records so that I know what to finish');

  const draft = page.getByRole('article', { name: /^User story:/ });
  await expect(draft.getByText('Not ready yet:')).toBeVisible();
  await expect(
    draft.getByText(
      /Affected Repositories lists "Health-RI\/img2catalog", which is not one of PO Box's repositories \(Health-RI\/healthri-stack\)/,
    ),
  ).toBeVisible();
  // Nothing is created from it: the ticket cannot be made while the repository is wrong.
  await expect(draft.getByText('Ready to create')).toBeHidden();
});

test('asks about a request too vague to draft, with answers to pick, then drafts from the answers', async ({
  page,
}) => {
  await openProduct(page, 'metadata-automation');
  await say(page, 'Something unclear about generating metadata');

  // No draft yet: the assistant asks first, with suggested answers.
  await expect(
    page.getByText('Before I draft this, I need to know what the work is.'),
  ).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  const questions = page.getByRole('region', { name: 'The assistant asks' });
  const part = questions.getByRole('group', {
    name: 'Which part of the product does this change?',
  });
  const formats = questions.getByRole('group', { name: 'Which formats must it support?' });
  await expect(questions.getByRole('button', { name: 'Send answers' })).toBeDisabled();

  await part.getByRole('radio', { name: 'The command-line tool' }).check();
  await formats.getByRole('checkbox', { name: 'Turtle' }).check();
  await formats.getByRole('checkbox', { name: 'JSON-LD' }).check();
  await formats.getByLabel('Or in your own words').fill('N-Triples later');
  await questions.getByRole('button', { name: 'Send answers' }).click();

  // The answers are sent as a message that says what was asked and what was chosen.
  const answers = page.getByRole('listitem').filter({ hasText: 'My answers to your questions:' });
  await expect(answers).toContainText('The command-line tool');
  await expect(answers).toContainText('Turtle; JSON-LD; N-Triples later');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(questions).toBeHidden();
});

test('keeps unanswered questions across a reload, and keeps the answers when sending fails', async ({
  page,
}) => {
  await openProduct(page, 'metadata-automation');
  await say(page, 'Something unclear about generating metadata');
  const questions = page.getByRole('region', { name: 'The assistant asks' });
  await expect(questions).toBeVisible();

  // The questions are part of the remembered conversation.
  await page.reload();
  await expect(questions).toBeVisible();
  const part = questions.getByRole('group', {
    name: 'Which part of the product does this change?',
  });
  await part.getByRole('radio', { name: 'The command-line tool' }).check();

  // The assistant fails once: the person is told, and nothing they picked is lost.
  await page.route(
    '**/api/chat',
    (route) =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'The assistant is not available right now. Try again.' }),
      }),
    { times: 1 },
  );
  await questions.getByRole('button', { name: 'Send answers' }).click();
  await expect(page.getByText('The assistant is not available right now.')).toBeVisible();
  await expect(part.getByRole('radio', { name: 'The command-line tool' })).toBeChecked();

  await questions.getByRole('button', { name: 'Send answers' }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(questions).toBeHidden();
});

test('marks the drafts a reply added or changed, and the reply links to each', async ({ page }) => {
  await openProduct(page, 'img2catalog');
  await say(page, 'There is a bug in the dataset count');

  const bug = page.getByRole('article', { name: /^Bug:/ });
  await expect(bug.getByText('New', { exact: true })).toBeVisible();
  const changes = page.getByRole('list', { name: 'Drafts this reply changed' });
  await expect(changes.getByText('New', { exact: true })).toBeVisible();

  // A follow-up fills in what the bug left open: the same draft, now marked as updated.
  await say(page, 'Staging shows 12 and production shows 10');
  await expect(page.getByText(/^I updated/)).toBeVisible();
  await expect(bug.getByText('Updated', { exact: true })).toBeVisible();
  await expect(bug.getByText('New', { exact: true })).toBeHidden();
  await expect(changes).toHaveCount(1);

  await changes.getByRole('button').click();
  await expect(page.locator('pob-draft-card')).toBeFocused();

  // Once the person edits the draft, the mark describes the assistant's version no more.
  await bug.getByRole('button', { name: /^Edit / }).click();
  await bug.getByRole('button', { name: 'Save' }).click();
  await expect(bug.getByText('Updated', { exact: true })).toBeHidden();
  await expect(changes).toBeHidden();
});

test('a reply that comes while the tab is in the background is noted in its title', async ({
  page,
}) => {
  await openProduct(page, 'img2catalog');
  await expect(page).toHaveTitle('PO Box');

  // A headless browser never hides its one tab, so the page is told it is hidden, as the
  // browser would tell it when the person switches to another tab.
  const setVisibility = (state: 'hidden' | 'visible') =>
    page.evaluate((visibility) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibility,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);

  await setVisibility('hidden');
  await say(page, 'Move the catalogue to the new hosting');
  await expect(page).toHaveTitle('New reply · PO Box');

  await setVisibility('visible');
  await expect(page).toHaveTitle('PO Box');
});

test('shows that a reply is on its way, then brings it into view, or offers to', async ({
  page,
}) => {
  // A short window, so a few messages make the page scroll.
  await page.setViewportSize({ width: 1280, height: 600 });
  await openProduct(page, 'img2catalog');
  for (const text of [
    '1. Move the catalogue\n2. Add a task for the docs',
    'Not needed',
    'Thanks',
  ]) {
    await say(page, text);
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  }

  // Each reply is held until the test lets it through, so there is time to look at the wait.
  // The handler hands over the function that lets its request through; `heldRequest` waits for
  // it, so the test never releases a request the handler has not reached yet.
  let handOver: (release: () => void) => void = () => undefined;
  const heldRequest = async (): Promise<() => void> =>
    new Promise((resolve) => {
      handOver = resolve;
    });
  await page.route('**/api/chat', async (route) => {
    await new Promise<void>((resolve) => {
      handOver(resolve);
    });
    await route.continue();
  });
  const messages = page.getByRole('list', { name: 'Messages' });
  const scrollY = async (): Promise<number> => page.evaluate(() => window.scrollY);

  // The person stays where they are: the page goes to the reply by itself. A bug comes with a
  // question under it, which makes the reply tall enough that the page has to move.
  let held = heldRequest();
  await say(page, 'There is a bug in the dashboard count');
  await expect(messages.getByText('Drafting…')).toBeVisible();
  const before = await scrollY();
  (await held)();
  const lastReply = messages.locator('.chat__message').last();
  await expect(lastReply).toContainText('I drafted');
  // The scroll is smooth, so it is waited for rather than read once.
  await expect.poll(scrollY).toBeGreaterThan(before);
  await expect(lastReply).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: /^New reply/ })).toBeHidden();

  // The person scrolls up while waiting: the page stays put and offers the reply instead.
  held = heldRequest();
  await say(page, 'Add a task for the search page');
  await expect(messages.getByText('Drafting…')).toBeVisible();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  (await held)();
  const offer = page.getByRole('button', { name: /^New reply/ });
  await expect(offer).toBeVisible();
  await expect(messages.locator('.chat__message').last()).not.toBeInViewport();
  // It belongs to the chat, so it is centred on the chat column, not on the page (which would
  // put it over the drafts).
  const centre = async (locator: Locator): Promise<number> => {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    return (box?.x ?? 0) + (box?.width ?? 0) / 2;
  };
  const chatCentre = await centre(page.getByRole('region', { name: 'Conversation' }));
  expect(Math.abs((await centre(offer)) - chatCentre)).toBeLessThan(2);
  await offer.click();
  await expect(messages.locator('.chat__message').last()).toBeInViewport({ ratio: 1 });
  await expect(offer).toBeHidden();
});
