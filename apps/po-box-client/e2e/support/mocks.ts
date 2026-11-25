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
}

/** The issues the Jira stand-in has been asked to create, oldest first. */
export async function createdIssues(): Promise<MockIssue[]> {
  const response = await fetch(`${jiraMockUrl}/__mock/issues`);
  const body = (await response.json()) as { issues: MockIssue[] };
  return body.issues;
}
