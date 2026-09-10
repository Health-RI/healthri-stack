/**
 * Mirrors `GET /api/me`'s response verbatim (see `fair-data-point-server`'s `main.rs::me`) —
 * plain serde field names, no camelCase renaming on the wire.
 */
export interface Me {
  sub: string;
  preferred_username: string | null;
  email: string | null;
  roles: string[];
}
