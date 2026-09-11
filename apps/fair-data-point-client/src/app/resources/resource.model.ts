import type { components } from '../core/api-types';

/**
 * Mirrors `ResourceSummary`'s wire shape (see `fair-data-point-server`'s `resources.rs`),
 * generated from the server's `OpenAPI` document — see `core/api-types.ts`.
 */
export type ResourceSummary = components['schemas']['ResourceSummary'];

/** The `201 Created` response of `ResourceService.submit` (see `resource.service.ts`). */
export type CreatedId = components['schemas']['CreatedId'];
