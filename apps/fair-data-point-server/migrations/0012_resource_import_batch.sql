-- The file import a resource was created by, so one import can be undone as a whole: the records
-- an import made as drafts and nobody has edited since are removed together by
-- `DELETE /resources/import/{batch}` (`resource_import.rs`). NULL for a resource created one at a
-- time. The id names nothing about the file or the person; it is only a shared label.
ALTER TABLE resources ADD COLUMN import_batch_id UUID;
CREATE INDEX resources_import_batch_idx ON resources (import_batch_id) WHERE import_batch_id IS NOT NULL;
