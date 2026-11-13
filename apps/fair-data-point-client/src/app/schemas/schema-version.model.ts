import type { components } from '../core/api-types';

/**
 * Mirrors `VersionSummary`'s wire shape (see `fair-data-point-server`'s `schema_versions.rs`),
 * generated from the server's `OpenAPI` document — see `core/api-types.ts`.
 */
export type VersionSummary = components['schemas']['VersionSummary'];

/** One page of a schema's versions, newest first, and how many it has in all. */
export type VersionPage = components['schemas']['VersionPage'];

/** Mirrors `ReleaseRequest`'s wire shape — the body of releasing a draft as a new version. */
export type ReleaseRequest = components['schemas']['ReleaseRequest'];

/** The `201 Created` response of `SchemaService.releaseVersion`. */
export type ReleasedVersion = components['schemas']['ReleasedVersion'];

/**
 * A single resource that would stop conforming if the open draft were released right now. Named
 * `Violation` here (rather than `resources/validation-report.model.ts`'s `ResourceViolation`)
 * since this feature folder defines its own alias for the same generated schema, the same way
 * that file does for its own — see `resources/validation-report.model.ts`'s doc comment.
 */
export type Violation = components['schemas']['Violation'];

/** One resource that would stop conforming if the open draft were released right now. */
export type Regression = components['schemas']['Regression'];

/** Mirrors `CompatibilityReport`'s wire shape — a read-only preview, nothing persisted. */
export type CompatibilityReport = components['schemas']['CompatibilityReport'];

/**
 * Mirrors `GraphDiff`'s wire shape (see `shacl_validation::diff` on the server) — a structural
 * diff between two SHACL documents' canonicalized graphs, invariant to whitespace, triple order,
 * and blank node labeling *within each document*. Each `added`/`removed` entry is one
 * canonicalized triple line, not a line of the original Turtle source.
 */
export type GraphDiff = components['schemas']['GraphDiff'];
