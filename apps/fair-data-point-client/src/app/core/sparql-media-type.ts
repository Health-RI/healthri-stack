/**
 * `Accept`-header media type this app asks `fair-data-point-server`'s `/search/sparql` endpoint
 * to negotiate SPARQL query results into. Only the tabular results format is requested — a
 * CONSTRUCT/DESCRIBE query gets back an RDF graph serialization instead (Turtle, since that
 * endpoint's own default applies when nothing in `Accept` matches an RDF format either), which
 * `parseSparqlResult` falls back to displaying as raw text rather than crashing on a
 * JSON-parse failure. See `apps/fair-data-point-server/src/sparql.rs`'s own allowlist for the
 * full negotiable set.
 */
export const SparqlMediaType = {
  resultsJson: 'application/sparql-results+json',
} as const;
