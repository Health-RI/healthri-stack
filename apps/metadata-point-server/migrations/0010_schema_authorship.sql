-- Who created a schema and who released each of its versions, for showing on the schema pages and
-- as a trail of who changed what. The `preferred_username` at the time, like `resources.owner_name`;
-- nothing else about the person is kept. Null for what predates this migration, and shown as
-- unknown rather than guessed.
ALTER TABLE metadata_schemas ADD COLUMN created_by TEXT;
ALTER TABLE metadata_schema_versions ADD COLUMN released_by TEXT;
