import type { components } from './api-types';

/**
 * `GET /api/summary`'s response shape: the resource types in use with their counts, and how many
 * schemas there are. Generated from `fair-data-point-server`'s `OpenAPI` document (see
 * `core/api-types.ts`).
 */
export type Summary = components['schemas']['Summary'];
