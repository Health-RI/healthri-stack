import { RdfMediaType } from './rdf-media-type';

/**
 * `Accept`-header media types this app asks `fair-data-point-server`'s `/search/sparql` endpoint to
 * answer in. A SELECT or ASK query is answered as SPARQL results JSON, which is what the app
 * reads; a CONSTRUCT or DESCRIBE query has no such form, so Turtle is asked for as the second
 * choice (the server refuses with 406 rather than answer in a format nobody asked for), and
 * `parseSparqlResult` shows it as raw text. See `apps/fair-data-point-server/src/sparql.rs` for the
 * full negotiable set.
 */
export const SparqlMediaType = {
  resultsJson: 'application/sparql-results+json',
} as const;

/** The whole `Accept` header the SPARQL page sends: results JSON first, Turtle as the fallback. */
export const SPARQL_ACCEPT = `${SparqlMediaType.resultsJson}, ${RdfMediaType.turtle};q=0.9`;
