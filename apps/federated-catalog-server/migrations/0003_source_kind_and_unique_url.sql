-- A source is either a FAIR Data Point or another federated catalog (a catalog of catalogs).
-- Existing rows predate nested catalogs, so they are all FAIR Data Points; the default only
-- backfills them and is dropped so every new row has to say which it is.
ALTER TABLE fdp_sources
    ADD COLUMN kind TEXT NOT NULL DEFAULT 'fdp'
        CONSTRAINT fdp_sources_kind_check CHECK (kind IN ('fdp', 'federated_catalog'));
ALTER TABLE fdp_sources ALTER COLUMN kind DROP DEFAULT;

-- The outcome of the last health check, when there is one.
ALTER TABLE fdp_sources
    ADD CONSTRAINT fdp_sources_health_status_check
        CHECK (last_health_status IN ('healthy', 'timed_out', 'failed'));

-- The same node registered twice would be queried twice per search.
ALTER TABLE fdp_sources ADD CONSTRAINT fdp_sources_base_url_key UNIQUE (base_url);
