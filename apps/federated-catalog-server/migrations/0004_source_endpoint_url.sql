-- A source's endpoint is no longer always a SPARQL endpoint: a FAIR Data Point still takes SPARQL,
-- but a nested federated catalog takes a structured search (its SPARQL proxy is gone), so the
-- column is named for what it is, the endpoint a search is sent to.
ALTER TABLE fdp_sources RENAME COLUMN sparql_endpoint_url TO endpoint_url;
