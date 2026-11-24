import type { components } from './api-types';

/**
 * `GET /api/me`'s response shape, generated from `po-box-server`'s `OpenAPI` document (see
 * `core/api-types.ts` — regenerate via `pnpm nx run po-box-client:generate-types` after
 * changing the server's `Me` struct).
 */
export type Me = components['schemas']['Me'];
