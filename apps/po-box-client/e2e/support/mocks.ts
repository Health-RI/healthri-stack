import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { workspaceRoot } from '@nx/devkit';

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
  /** The custom fields Jira got, by field id (`customfield_10016` is story points). */
  custom_fields: Record<string, unknown>;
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

/** The GitHub stand-in's address (see `playwright.config.mts`). */
export const githubMockUrl = 'http://localhost:8097';

/**
 * The folder the server keeps each product's built text in (`PRODUCT_CONTEXT_DIR` in
 * `playwright.config.mts`, relative to the workspace root).
 */
const productContextDir = join(workspaceRoot, 'apps/po-box-server/.product-context-e2e');

/** What a built text was made from, as the server records it beside the text (`<id>.build.json`). */
export interface BuildRecord {
  commit: string;
  inputs: string;
}

/**
 * What the server has built and kept for a product: its text and what it was built from, or `null`
 * for either that is not there yet.
 */
export async function builtProductContext(
  productId: string,
): Promise<{ text: string | null; record: BuildRecord | null }> {
  // The path is a fixed folder plus an id the test itself passes in, not input from anyone else.
  const read = (extension: string) =>
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- test code, see above
    readFile(join(productContextDir, `${productId}.${extension}`), 'utf8').catch(() => null);
  const record = await read('build.json');
  return {
    text: await read('md'),
    record: record === null ? null : (JSON.parse(record) as BuildRecord),
  };
}

/** Every request the GitHub stand-in has had, oldest first (`head:owner/repo`, `archive:owner/repo@sha`). */
export async function githubRequests(): Promise<string[]> {
  const response = await fetch(`${githubMockUrl}/__mock/requests`);
  return (await response.json()) as string[];
}

/** The commit the GitHub stand-in says a repository is at, as the server's check reads it. */
export async function repositoryHead(repo: string): Promise<string> {
  const response = await fetch(`${githubMockUrl}/repos/${repo}/commits/HEAD`);
  return (await response.text()).trim();
}
