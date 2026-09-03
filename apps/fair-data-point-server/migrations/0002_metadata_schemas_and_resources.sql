CREATE TABLE metadata_schemas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label TEXT NOT NULL,
    shacl_document TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Only data that conforms to its metadata schema is ever inserted here; a failed
-- validation returns the report to the caller without persisting anything.
CREATE TABLE resources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    metadata_schema_id UUID NOT NULL REFERENCES metadata_schemas(id) ON DELETE CASCADE,
    rdf_document TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
