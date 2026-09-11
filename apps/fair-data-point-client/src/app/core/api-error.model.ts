import type { components } from './api-types';

/**
 * Every error response from this server uses this shape (`{ "error": "<message>" }`, see
 * `fair-data-point-server`'s `error.rs`), *except* a resource submission's `422`, which carries a
 * structured `ValidationReport` instead (see `resources/validation-report.model.ts`). Narrowing
 * rather than assuming keeps a caller from rendering garbage as if it were the server's own
 * message. Generated from the server's `OpenAPI` document — see `core/api-types.ts`.
 */
export type ApiErrorBody = components['schemas']['ApiErrorBody'];

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { error?: unknown }).error === 'string'
  );
}
