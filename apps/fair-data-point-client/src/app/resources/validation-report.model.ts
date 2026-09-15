import type { components } from '../core/api-types';
import type { SchemaValidationResult } from './resource.model';

/**
 * Mirrors `shacl_validation::Violation`'s wire shape (returned as part of the body of a `422`
 * from `POST .../resources` or `PUT /resources/{id}`), generated from the server's `OpenAPI`
 * document — see `core/api-types.ts`. Named `ResourceViolation` here (rather than `Violation`)
 * since this is the only place this client sees it.
 */
export type ResourceViolation = components['schemas']['Violation'];

export type ValidationReport = components['schemas']['ValidationReport'];

/**
 * A `422` response body from `create`/`update` is a `SchemaValidationResult[]` (one entry per
 * requested schema), not a bare `ValidationReport` — a malformed request, an auth failure
 * reusing the same status incorrectly, etc. would not be either shape. Narrowing this way
 * (rather than assuming) keeps `ResourceEditor` from rendering garbage as if it were a
 * violations list.
 */
export function isSchemaValidationResults(value: unknown): value is SchemaValidationResult[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        'schema_id' in entry &&
        'conforms' in entry &&
        'report' in entry,
    )
  );
}

