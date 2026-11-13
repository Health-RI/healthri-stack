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
