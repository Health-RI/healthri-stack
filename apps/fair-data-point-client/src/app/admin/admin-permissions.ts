import type { Me } from '../core/me.model';

/**
 * The realm role that may read the audit log, declared next to the screens it gates (the server's
 * own check, with the same name, is `audit_log.rs`). It only decides what is *shown*: the server
 * refuses anyone else with a 403 regardless.
 */
const ROLE_ADMIN = 'admin';

/** Whether `me` is an admin; a visitor who is not signed in never is. */
export function isAdmin(me: Me | null | undefined): boolean {
  return me?.roles.includes(ROLE_ADMIN) ?? false;
}
