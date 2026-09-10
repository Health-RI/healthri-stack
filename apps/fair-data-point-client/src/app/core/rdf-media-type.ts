/**
 * `Accept`-header media types this app asks the server to negotiate RDF documents into, instead
 * of scattering the raw strings through every service that fetches one. Mirrors the format set
 * `shacl_validation::negotiate_rdf` understands server-side (see
 * `fair-data-point-server`'s `dcat::rdf_response::negotiate`) — only `turtle` is used today, but
 * new entries belong here, not as inline literals, as more negotiated formats are consumed
 * (e.g. the download-as-ttl/rdf+xml/json-ld links a future milestone will add).
 */
export const RdfMediaType = {
  turtle: 'text/turtle',
} as const;
