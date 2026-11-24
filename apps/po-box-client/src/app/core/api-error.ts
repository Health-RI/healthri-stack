import { HttpErrorResponse } from '@angular/common/http';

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
