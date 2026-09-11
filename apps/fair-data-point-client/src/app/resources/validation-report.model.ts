/**
 * Mirrors `shacl_validation::{ValidationReport,Violation}`'s wire shape verbatim (returned as
 * the body of a `422` from `POST .../resources` or `PUT /resources/{id}`) — snake_case, no
 * renaming.
 */
export interface ResourceViolation {
  focus_node: string;
  result_path: string | null;
  message: string | null;
}

export interface ValidationReport {
  conforms: boolean;
  violations: ResourceViolation[];
}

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
