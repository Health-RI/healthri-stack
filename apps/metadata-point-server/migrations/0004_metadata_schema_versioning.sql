CREATE TABLE metadata_schema_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    schema_id UUID NOT NULL REFERENCES metadata_schemas(id) ON DELETE CASCADE,
    version TEXT NOT NULL,                          -- semver string, e.g. "1.0.0"
    label TEXT NOT NULL,
    shacl_document TEXT NOT NULL,
    target_classes TEXT[] NOT NULL DEFAULT '{}',    -- auto-extracted at release time
    abstract_schema BOOLEAN NOT NULL DEFAULT false,
    extend_schema_ids UUID[] NOT NULL DEFAULT '{}', -- other metadata_schemas.id FAMILY ids
    -- Resolved once at release time from extend_schema_ids (each taken as whichever version of
    -- that family was latest AT RELEASE TIME) and never touched again: extending an abstract
    -- schema is conceptually a dependency, and this repo never lets a dependency silently float
    -- to whatever's newest (see the workspace Cargo.toml/pnpm-lock pinning philosophy) — the same
    -- principle applies here. To pick up a newer version of an extended schema, the extending
    -- schema must explicitly release a new version too.
    resolved_extend_version_ids UUID[] NOT NULL DEFAULT '{}',
    latest BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (schema_id, version)
);
-- Backstop against a buggy/racing release ever producing two "current" versions for one family.
CREATE UNIQUE INDEX metadata_schema_versions_one_latest_per_schema
    ON metadata_schema_versions (schema_id) WHERE latest;

CREATE TABLE metadata_schema_drafts (
    -- A bare PK enforces "at most one open draft per family" for free.
    schema_id UUID PRIMARY KEY REFERENCES metadata_schemas(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    shacl_document TEXT NOT NULL,
    abstract_schema BOOLEAN NOT NULL DEFAULT false,
    extend_schema_ids UUID[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Backfill one initial version per existing schema row, then shrink metadata_schemas to a thin,
-- version-independent family anchor (resources.metadata_schema_id's FK into it is untouched).
INSERT INTO metadata_schema_versions (schema_id, version, label, shacl_document)
    SELECT id, '1.0.0', label, shacl_document FROM metadata_schemas;
ALTER TABLE metadata_schemas DROP COLUMN label;
ALTER TABLE metadata_schemas DROP COLUMN shacl_document;

-- Which specific (immutable) version a resource was actually validated against. This pin is what
-- makes "no automatic re-validation when a schema changes" a safe decision: it never changes on
-- its own, so a resource's recorded validity never drifts out from under it.
ALTER TABLE resources ADD COLUMN metadata_schema_version_id UUID
    REFERENCES metadata_schema_versions(id);
UPDATE resources SET metadata_schema_version_id = (
    SELECT id FROM metadata_schema_versions
    WHERE schema_id = resources.metadata_schema_id AND version = '1.0.0'
);
ALTER TABLE resources ALTER COLUMN metadata_schema_version_id SET NOT NULL;
