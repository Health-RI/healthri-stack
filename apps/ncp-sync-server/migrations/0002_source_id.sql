-- Datasets are keyed by their id in whichever catalogue the service reads (Piveau's dataset ids
-- are not UUIDs), so the key becomes text and loses its CKAN-specific name.
ALTER TABLE sync_record RENAME COLUMN ckan_id TO source_id;
ALTER TABLE sync_record ALTER COLUMN source_id TYPE TEXT;
ALTER TABLE sync_event RENAME COLUMN ckan_id TO source_id;
ALTER TABLE sync_event ALTER COLUMN source_id TYPE TEXT;
ALTER INDEX sync_event_ckan_id RENAME TO sync_event_source_id;
