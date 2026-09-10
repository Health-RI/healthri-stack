/**
 * Mirrors `ResourceSummary`'s wire shape verbatim (see `fair-data-point-server`'s
 * `resources.rs`) — plain serde field names (snake_case), no camelCase renaming.
 */
export interface ResourceSummary {
  id: string;
  metadata_schema_version_id: string;
  owner_subject: string;
  created_at: string;
}
