CREATE USER metadata_point WITH PASSWORD 'metadata_point';
CREATE DATABASE metadata_point OWNER metadata_point;

CREATE USER federated_catalog WITH PASSWORD 'federated_catalog';
CREATE DATABASE federated_catalog OWNER federated_catalog;

CREATE USER ncp_sync WITH PASSWORD 'ncp_sync';
CREATE DATABASE ncp_sync OWNER ncp_sync;

-- Extra instances for federated-catalog-client's e2e suite: two more Metadata Points and a
-- nested federated catalog, each needing a database of its own (see that suite's
-- playwright.config.mts). Postgres only runs this directory on a fresh volume, so an existing
-- local volume needs `docker compose down -v` once to pick these up.
CREATE DATABASE metadata_point_e2e_alpha OWNER metadata_point;
CREATE DATABASE metadata_point_e2e_beta OWNER metadata_point;
CREATE DATABASE federated_catalog_e2e_nested OWNER federated_catalog;
