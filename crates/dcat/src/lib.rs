//! Shared DCAT-AP building blocks for FDP-shaped servers.
//!
//! Used by both `fair-data-point-server` (a leaf FAIR Data Point) and `catalog-server` (a
//! federating aggregate that behaves like one): RDF/JSON content negotiation
//! ([`rdf_response`]), DCAT-AP vocabulary IRIs ([`vocab`]), and the canonical federated
//! dataset-search query template ([`query`]).

pub mod query;
pub mod rdf_response;
pub mod vocab;
