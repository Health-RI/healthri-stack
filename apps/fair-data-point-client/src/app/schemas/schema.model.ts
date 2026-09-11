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

/**
 * Mirrors `CreateMetadataSchemaRequest`'s wire shape verbatim (see `fair-data-point-server`'s
 * `metadata_schemas.rs`) — snake_case, no renaming. Creates a schema family's initial *open
 * draft*, not a released version — see `schema.service.ts`'s `create` doc comment for what that
 * means client-side.
 */
export interface CreateMetadataSchemaRequest {
  label: string;
  shacl_document: string;
  abstract_schema: boolean;
  extend_schema_ids: string[];
}
