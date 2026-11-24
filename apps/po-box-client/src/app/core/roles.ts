import type { Me } from './me.model';

/**
 * The realm role that may use PO Box. Mirrors `po-box-server`'s own `ROLE_PRODUCT_OWNER` in
 * `access.rs`, which is what actually enforces it; this only decides whether to offer the UI. A
 * role name is policy specific to the feature it gates, so it lives here next to that feature
 * rather than on `Me` or a shared service.
 */
const PRODUCT_OWNER_ROLE = 'product-owner';

export function isProductOwner(me: Me): boolean {
  return me.roles.includes(PRODUCT_OWNER_ROLE);
}
