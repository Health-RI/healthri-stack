import { HttpErrorResponse } from '@angular/common/http';
import type { PersonalDataKind } from './chat.model';

/** The status the server answers a request without a (live) session with. */
export const HTTP_UNAUTHORIZED = 401;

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
  /**
   * The drafts that hold some (the person can type into drafts, and they go to the assistant
   * too), by id, so they can be opened for editing.
   */
  draftIds: string[];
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
  const { kinds, in_message, draft_ids } = body as {
    kinds: unknown;
    in_message?: unknown;
    draft_ids?: unknown;
  };
  if (!Array.isArray(kinds)) {
    return null;
  }
  return {
    kinds: kinds as PersonalDataKind[],
    inMessage: in_message === true,
    draftIds: Array.isArray(draft_ids)
      ? draft_ids.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

/** Whether a request failed because the person is not (or no longer) signed in to Atlassian. */
export function isJiraNotConnected(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === HTTP_PRECONDITION_FAILED;
}

/**
 * Whether a request failed because PO Box no longer has a session for the person: the cookie is
 * gone or expired, or the server restarted (it keeps sessions in memory, and the hosting stops it
 * when idle). Signing in again is the fix; the request itself was fine.
 */
export function isSessionEnded(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === HTTP_UNAUTHORIZED;
}
