/** Where the Jira stand-in listens (see `playwright.config.mts`); its control route shows what was created. */
export const jiraMockUrl = 'http://localhost:8095';

export interface MockIssue {
  key: string;
  project: string;
  issue_type: string;
  summary: string;
  reporter_account_id: string;
  labels: string[];
  parent: string | null;
  /** The description Jira got, in Atlassian Document Format. */
  description: unknown;
}

/** The issues the Jira stand-in has been asked to create, oldest first. */
export async function createdIssues(): Promise<MockIssue[]> {
  const response = await fetch(`${jiraMockUrl}/__mock/issues`);
  const body = (await response.json()) as { issues: MockIssue[] };
  return body.issues;
}

/** The Anthropic stand-in's address (see `playwright.config.mts`). */
export const anthropicMockUrl = 'http://localhost:8096';

/** How many requests the assistant stand-in has received, to show that a message did or did not reach it. */
export async function assistantRequestCount(): Promise<number> {
  const response = await fetch(`${anthropicMockUrl}/__mock/requests`);
  const body = (await response.json()) as { requests: unknown[] };
  return body.requests.length;
}

/** Makes the Atlassian stand-in forget every token it has issued, as removing the app from an Atlassian account does. */
export async function revokeAtlassianAccess(): Promise<void> {
  await fetch(`${jiraMockUrl}/__mock/revoke`, { method: 'POST' });
}
