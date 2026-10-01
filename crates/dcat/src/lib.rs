//! DCAT-AP vocabulary and federated dataset-search query building for `federated-catalog-server`.
//!
//! `federated-catalog-server` is the sole consumer: DCAT-AP/DCTERMS vocabulary IRIs ([`vocab`]) and the
//! canonical federated dataset-search CONSTRUCT query template ([`query`]) it uses to build and
//! search its aggregated catalog. Generic RDF/JSON `Accept`-header content negotiation (shared
//! with `fair-data-point-server`, which has no DCAT-specific need) lives in the separate
//! `rdf-negotiation` crate instead, not here.

pub mod query;
pub mod vocab;
