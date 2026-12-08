-- What a resource says about each field, one row per distinct (field, value), so the catalogue's
-- field filters ("facets") are ordinary SQL beside the rest of the list query - filtered, ordered,
-- counted and paged in one place - instead of a lookup in the triple store whose answer has to be
-- carried back. Like the summary columns of 0008 this is a derived read model: the RDF document
-- stays the source of truth, rows are rebuilt whenever a resource is saved, and nothing edits them.
--
-- `field` is a predicate IRI and `value` the text of an object (a literal's value, or an IRI).
-- A node object has no text and is not indexed. `value_date` and `value_number` are set when the
-- value is a date (or the date part of a date-time) or a number, so a range is a typed comparison.
CREATE TABLE resource_field_values (
    resource_id  UUID NOT NULL REFERENCES resources (id) ON DELETE CASCADE,
    field        TEXT NOT NULL,
    value        TEXT NOT NULL,
    value_date   DATE,
    value_number NUMERIC
);

-- A resource's own rows, and "does this resource have this field" (the filter is an EXISTS per
-- candidate resource).
CREATE INDEX resource_field_values_resource_idx ON resource_field_values (resource_id, field);
-- Range filters and bounds. NULLs are not stored in these, so a field with no dates costs nothing.
CREATE INDEX resource_field_values_date_idx ON resource_field_values (field, value_date)
    WHERE value_date IS NOT NULL;
CREATE INDEX resource_field_values_number_idx ON resource_field_values (field, value_number)
    WHERE value_number IS NOT NULL;
-- Picked values. A hash index, since a value can be longer than a b-tree entry may be.
CREATE INDEX resource_field_values_value_idx ON resource_field_values USING HASH (value);

-- Which resources have been indexed above. Rows that predate this migration are filled in once at
-- startup (`resource_fields::backfill`), since reading the values needs an RDF parser, not SQL.
ALTER TABLE resources ADD COLUMN fields_indexed BOOLEAN NOT NULL DEFAULT false;
