import type { components } from './api-types';

/**
 * `GET /api/me`'s response shape, generated from `federated-catalog-server`'s `OpenAPI` document (see
 * `core/api-types.ts` — regenerate via `pnpm nx run federated-catalog-client:generate-types` after
 * changing the server's `Me` struct).
 */
export type Me = components['schemas']['Me'];
