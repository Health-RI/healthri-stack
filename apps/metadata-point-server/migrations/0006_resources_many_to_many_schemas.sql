-- A resource can conform to zero, one, or many metadata schema versions (the 'extend'
-- functionality already makes single-schema-per-resource too narrow in practice) - replaces the
-- old NOT NULL metadata_schema_id/metadata_schema_version_id FKs on `resources` with a join
-- table. Only a link that actually conforms is ever stored (see `resources.rs`'s `create`,
-- `update`, `link_schema`) - there is no "non-conforming link" row to represent an override.
CREATE TABLE resource_metadata_schemas (
    resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    metadata_schema_version_id UUID NOT NULL REFERENCES metadata_schema_versions(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (resource_id, metadata_schema_version_id)
);
CREATE INDEX resource_metadata_schemas_version_idx
    ON resource_metadata_schemas (metadata_schema_version_id);

-- Every existing resource already conforms to its pinned schema version - submit/update never
-- persisted a non-conforming document under the old one-schema-per-resource model.
INSERT INTO resource_metadata_schemas (resource_id, metadata_schema_version_id)
    SELECT id, metadata_schema_version_id FROM resources;

ALTER TABLE resources DROP COLUMN metadata_schema_id;
ALTER TABLE resources DROP COLUMN metadata_schema_version_id;
