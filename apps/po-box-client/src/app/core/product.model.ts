import type { components } from './api-types';

/**
 * A product a Product Owner can write tickets for, as `GET /api/products` returns it. Generated
 * from `po-box-server`'s `OpenAPI` document (see `core/api-types.ts`; regenerate with
 * `pnpm nx run po-box-client:generate-types`).
 */
export type Product = components['schemas']['ProductView'];
