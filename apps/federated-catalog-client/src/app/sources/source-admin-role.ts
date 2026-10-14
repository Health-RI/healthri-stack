import type { Me } from '../core/me.model';

/**
 * The realm role that may manage connected sources. Mirrors `federated-catalog-server`'s own
 * `ROLE_ADMIN` in `sources.rs`, which is what actually enforces it; this only decides whether
 * to offer the UI. A role name is policy specific to the feature it gates, so it lives here next
 * to that feature rather than on `Me` or a shared service.
 */
const SOURCES_ADMIN_ROLE = 'admin';

export function canManageSources(me: Me): boolean {
  return me.roles.includes(SOURCES_ADMIN_ROLE);
}
