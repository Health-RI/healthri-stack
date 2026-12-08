import type { components, operations } from '../core/api-types';

/**
 * Mirrors `MetadataSchemaSummary`'s wire shape (see `fair-data-point-server`'s
 * `metadata_schemas.rs`), generated from the server's `OpenAPI` document — see
 * `core/api-types.ts`. Always describes the *latest published version* of a schema; there is no
 * JSON summary for a schema's open draft or older versions here (see the `/draft` and
 * `/versions` endpoints for those).
 */
export type MetadataSchemaSummary = components['schemas']['MetadataSchemaSummary'];

/** One page of schemas and how many there are in all (`GET /metadata-schemas`). */
export type MetadataSchemaPage = components['schemas']['MetadataSchemaPage'];

/** What a list of schemas can be ordered by. */
export type SchemaSort = NonNullable<
  operations['list_metadata_schemas']['parameters']['query']
>['sort'] &
  string;

/**
 * Mirrors `CreateMetadataSchemaRequest`'s wire shape (see `fair-data-point-server`'s
 * `metadata_schemas.rs`). Creates a schema family's initial *open draft*, not a released version
 * — see `schema.service.ts`'s `create` doc comment for what that means client-side.
 */
export type CreateMetadataSchemaRequest = components['schemas']['CreateMetadataSchemaRequest'];

/** The `201 Created` response of `SchemaService.create` (see `schema.service.ts`). */
export type CreatedId = components['schemas']['CreatedId'];
