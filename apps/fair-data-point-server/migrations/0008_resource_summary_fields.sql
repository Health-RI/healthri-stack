-- What a resource *is*, derived from its RDF document each time it is saved (see
-- `resource_summary.rs`), so a list can show a title, a type and a description - and be searched
-- and filtered - without parsing every stored document on every request. The document stays the
-- source of truth; these columns are a derived read model and are rebuilt, never edited.
--
-- Rows that predate this migration are filled in once at startup (`resources::backfill_summaries`,
-- driven by `summary_derived`), since extracting a title needs an RDF parser, not SQL.
ALTER TABLE resources ADD COLUMN title TEXT;
ALTER TABLE resources ADD COLUMN description TEXT;
ALTER TABLE resources ADD COLUMN types TEXT[] NOT NULL DEFAULT '{}';
-- Every literal in the document, one per line: the haystack a text search runs over. Literals
-- only (no IRIs, no prefixes), so a search for "health" matches what a person wrote, not the
-- namespace of every term used.
ALTER TABLE resources ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
-- The submitter's `preferred_username` at write time, for showing who owns a resource. Nothing
-- else about the user is stored; `owner_subject` remains the identity authorization uses.
ALTER TABLE resources ADD COLUMN owner_name TEXT;
ALTER TABLE resources ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE resources ADD COLUMN summary_derived BOOLEAN NOT NULL DEFAULT false;

UPDATE resources SET updated_at = created_at;
CREATE INDEX resources_types_idx ON resources USING GIN (types);
