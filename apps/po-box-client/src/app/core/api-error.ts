import { HttpErrorResponse } from '@angular/common/http';
import type { PersonalDataKind } from './chat.model';

/** The status the server answers a message that may hold personal data with. */
const HTTP_CONFLICT = 409;

/** The status the server answers a Jira request from someone who has not signed in to Atlassian with. */
const HTTP_PRECONDITION_FAILED = 412;

/** What to say when the server gave no explanation of its own (it was unreachable, or crashed). */
const GENERIC_MESSAGE = 'Something went wrong. Try again in a moment.';

/**
 * The sentence to show a person for a failed request. The server's own errors are written for
 * people (`{ "error": "…" }`: which role is missing, what is still wrong with the ticket), so
 * they are shown as they are; anything else gets a generic line rather than a status code.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    const body: unknown = error.error;
    if (typeof body === 'object' && body !== null && 'error' in body) {
      const message = (body as { error: unknown }).error;
      if (typeof message === 'string' && message.trim() !== '') {
        return message;
      }
    }
  }
  return GENERIC_MESSAGE;
}

/**
 * The kinds of personal data the server recognised when it held a message back (a `409` with a
 * `kinds` list), or `null` for any other failure.
 */
export function personalDataKinds(error: unknown): PersonalDataKind[] | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== HTTP_CONFLICT) {
    return null;
  }
  const body: unknown = error.error;
  if (typeof body !== 'object' || body === null || !('kinds' in body)) {
    return null;
  }
  const { kinds } = body as { kinds: unknown };
  return Array.isArray(kinds) ? (kinds as PersonalDataKind[]) : null;
}

/** Whether a request failed because the person is not (or no longer) signed in to Atlassian. */
export function isJiraNotConnected(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === HTTP_PRECONDITION_FAILED;
}
