import { HttpErrorResponse } from '@angular/common/http';
import type { components } from './api-types';

/**
 * Every error response from this server uses this shape (`{ "error": "<message>" }`, see
 * `federated-catalog-server`'s `error.rs`). Generated from the server's `OpenAPI` document — see
 * `core/api-types.ts`.
 */
export type ApiErrorBody = components['schemas']['ApiErrorBody'];

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { error?: unknown }).error === 'string'
  );
}

/**
 * The server's own message for a failed request when it sent one, `fallback` otherwise (a
 * network failure, or a response that isn't this server's error shape).
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse && isApiErrorBody(error.error)) {
    return error.error.error;
  }
  return fallback;
}
