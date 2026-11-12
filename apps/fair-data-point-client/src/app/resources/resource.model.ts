import type { components } from '../core/api-types';

/**
 * Mirrors `ResourceSummary`'s wire shape (see `fair-data-point-server`'s `resources.rs`),
 * generated from the server's `OpenAPI` document — see `core/api-types.ts`.
 */
export type ResourceSummary = components['schemas']['ResourceSummary'];

/** One metadata schema a resource currently, actually conforms to — see `SchemaLink` server-side. */
export type SchemaLink = components['schemas']['SchemaLink'];

/** One schema's outcome from a `create`/`update`/`validate` call — see `resources.rs`. */
export type SchemaValidationResult = components['schemas']['SchemaValidationResult'];

/** The `201 Created` response of `ResourceService.submit`/`createDraft` (see `resource.service.ts`). */
export type ResourceWriteResult = components['schemas']['ResourceWriteResult'];

/** One `rdf:type` in use and how many resources have it - see `ResourceService.listTypes`. */
export type ResourceTypeCount = components['schemas']['ResourceTypeCount'];
