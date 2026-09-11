/**
 * Mirrors `AppError`'s JSON shape verbatim (`{ "error": "<message>" }` — see
 * `fair-data-point-server`'s `error.rs`), which every error response from this server uses
 * *except* a resource submission's `422`, which carries a structured `ValidationReport` instead
 * (see `resources/validation-report.model.ts`). Narrowing rather than assuming keeps a caller
 * from rendering garbage as if it were the server's own message.
 */
export interface ApiErrorBody {
  error: string;
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { error?: unknown }).error === 'string'
  );
}
