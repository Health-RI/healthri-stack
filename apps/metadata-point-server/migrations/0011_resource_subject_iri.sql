-- The IRI of the node a resource describes (the dataset itself, in a dataset's record), derived
-- from its document like the other summary columns (`resource_summary.rs`). Two published records
-- describing the same IRI are two answers to "what is this dataset?" that can disagree, and a
-- federation that merges records by IRI would blend them into one; `resources.rs` refuses to
-- publish a second record for an IRI another published record already describes, and this column
-- is what it checks and what the record page lists "other records of this dataset" by.
-- NULL when the described node is a blank node (it has no identity to share) or the document
-- cannot be read.
ALTER TABLE resources ADD COLUMN subject_iri TEXT;
CREATE INDEX resources_subject_iri_idx ON resources (subject_iri) WHERE subject_iri IS NOT NULL;

-- Derive it for every existing row once, at startup, through the same backfill that filled the
-- other summary columns (`resources::backfill_summaries`): extracting it needs an RDF parser.
UPDATE resources SET summary_derived = false;
