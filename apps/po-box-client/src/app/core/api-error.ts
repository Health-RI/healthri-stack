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

/** What the server found when it held a request back for possible personal data. */
export interface PersonalDataHold {
  kinds: PersonalDataKind[];
  /** The newest message holds some. */
  inMessage: boolean;
  /** A draft holds some (the person can type into drafts, and they go to the assistant too). */
  inDrafts: boolean;
}

/**
 * What the server recognised when it held a request back (a `409` with a `kinds` list, and where
 * it found them), or `null` for any other failure.
 */
export function personalDataHold(error: unknown): PersonalDataHold | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== HTTP_CONFLICT) {
    return null;
  }
  const body: unknown = error.error;
  if (typeof body !== 'object' || body === null || !('kinds' in body)) {
    return null;
  }
  const { kinds, in_message, in_drafts } = body as {
    kinds: unknown;
    in_message?: unknown;
    in_drafts?: unknown;
  };
  if (!Array.isArray(kinds)) {
    return null;
  }
  return {
    kinds: kinds as PersonalDataKind[],
    inMessage: in_message === true,
    inDrafts: in_drafts === true,
  };
}

/** Whether a request failed because the person is not (or no longer) signed in to Atlassian. */
export function isJiraNotConnected(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === HTTP_PRECONDITION_FAILED;
}
