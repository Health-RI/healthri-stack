-- The FAIR Data Point is renamed Metadata Point: the sources table, its constraints and the stored
-- source kind follow. The kind check has to go before the values it forbids are written.
ALTER TABLE fdp_sources RENAME TO metadata_point_sources;
ALTER TABLE metadata_point_sources RENAME CONSTRAINT fdp_sources_pkey TO metadata_point_sources_pkey;
ALTER TABLE metadata_point_sources
    RENAME CONSTRAINT fdp_sources_health_status_check TO metadata_point_sources_health_status_check;
ALTER TABLE metadata_point_sources
    RENAME CONSTRAINT fdp_sources_base_url_key TO metadata_point_sources_base_url_key;

ALTER TABLE metadata_point_sources DROP CONSTRAINT fdp_sources_kind_check;
UPDATE metadata_point_sources SET kind = 'metadata_point' WHERE kind = 'fdp';
ALTER TABLE metadata_point_sources
    ADD CONSTRAINT metadata_point_sources_kind_check
        CHECK (kind IN ('metadata_point', 'federated_catalog'));
