import { HttpStatusCode } from '@angular/common/http';

/**
 * Whether a failed load was the server saying the thing does not exist (rather than the load
 * failing). A resource's `.error()` holds the HTTP error itself, or wraps it in `cause`.
 */
export function isNotFoundError(error: unknown): boolean {
  const candidate = error as { status?: number; cause?: { status?: number } } | undefined;
  return (
    candidate?.status === HttpStatusCode.NotFound ||
    candidate?.cause?.status === HttpStatusCode.NotFound
  );
}

/**
 * The server's own explanation of a refusal (its `{ "error": "..." }` body) when the refusal is a
 * conflict: the request was understood and is refused for a reason the person can act on, such
 * as another record already describing the same dataset. `null` for anything else, which the
 * caller describes in its own words.
 */
export function conflictMessage(error: unknown): string | null {
  const candidate = error as { status?: number; error?: { error?: unknown } } | undefined;
  const message = candidate?.error?.error;
  return candidate?.status === HttpStatusCode.Conflict && typeof message === 'string'
    ? message
    : null;
}
