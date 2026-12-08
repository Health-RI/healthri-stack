import type { components } from './api-types';

/**
 * `GET /api/me`'s response shape, generated from `fair-data-point-server`'s `OpenAPI` document
 * (see `core/api-types.ts` — regenerate via `pnpm nx run fair-data-point-client:generate-types`
 * after changing the server's `Me` struct).
 */
export type Me = components['schemas']['Me'];
