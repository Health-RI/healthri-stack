import type { components } from '../core/api-types';

/**
 * Mirrors `shacl_validation::Violation`'s wire shape (returned as part of the body of a `422`
 * from `POST .../resources` or `PUT /resources/{id}`), generated from the server's `OpenAPI`
 * document — see `core/api-types.ts`. Named `ResourceViolation` here (rather than `Violation`)
 * since this is the only place this client sees it.
 */
export type ResourceViolation = components['schemas']['Violation'];

export type ValidationReport = components['schemas']['ValidationReport'];

/**
 * A `422` response body is only a `ValidationReport` if the request actually reached SHACL
 * validation — a malformed request, an auth failure reusing the same status incorrectly, etc.
 * would not be. Narrowing this way (rather than assuming) keeps `ResourceEditor` from rendering
 * garbage as if it were a violations list.
 */
export function isValidationReport(value: unknown): value is ValidationReport {
  return (
    typeof value === 'object' &&
    value !== null &&
    'conforms' in value &&
    'violations' in value &&
    Array.isArray((value as { violations: unknown }).violations)
  );
}
