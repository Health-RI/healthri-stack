/**
 * Mirrors `MetadataSchemaSummary`'s wire shape verbatim (see `fair-data-point-server`'s
 * `metadata_schemas.rs`) — plain serde field names (snake_case), no camelCase renaming. Always
 * describes the *latest published version* of a schema; there is no JSON summary for a schema's
 * open draft or older versions here (see the `/draft` and `/versions` endpoints for those).
 */
export interface MetadataSchemaSummary {
  id: string;
  label: string;
  version: string;
  target_classes: string[];
  abstract_schema: boolean;
  created_at: string;
}
