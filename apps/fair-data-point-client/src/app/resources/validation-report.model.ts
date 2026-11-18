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

/**
 * One report for the form from the results of every schema it was checked against: it matches
 * when every schema matches, and lists each problem once. An edit is checked against every schema
 * the resource is linked to, and two profiles often say the same thing (both require a title), so
 * the same violation from both is shown a single time.
 */
export function combinedReport(
  results: readonly SchemaValidationResult[],
): ValidationReport | null {
  if (results.length === 0) {
    return null;
  }
  const seen = new Set<string>();
  const violations: ResourceViolation[] = [];
  for (const violation of results.flatMap((result) => result.report.violations)) {
    const key = JSON.stringify([violation.focus_node, violation.result_path, violation.message]);
    if (!seen.has(key)) {
      seen.add(key);
      violations.push(violation);
    }
  }
  return { conforms: results.every((result) => result.conforms), violations };
}

/**
 * The links saving an edit anyway would remove: those to a schema the edited content no longer
 * matches. The server keeps a link only while the resource conforms to it.
 */
export function linksDroppedBy<Link extends { readonly schema_id: string }>(
  results: readonly SchemaValidationResult[],
  links: readonly Link[],
): Link[] {
  const failing = new Set(
    results.filter((result) => !result.conforms).map((result) => result.schema_id),
  );
  return links.filter((link) => failing.has(link.schema_id));
}
