//! Library crate for `fair-data-point-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the exact same route topology — and derive its
//! `OpenAPI` document from it — without needing a database connection, Keycloak config, or any
//! other piece of runtime state that only `main.rs` actually has.

pub mod dto;
pub mod error;
mod health;
mod me;
mod metadata_schemas;
mod paging;
pub mod rdf_index;
mod resource_facets;
mod resource_fields;
mod resource_summary;
mod resources;
mod schema_composition;
mod schema_drafts;
mod schema_versions;
mod sparql;

use std::sync::Arc;

use axum::routing::{get, post};
use triple_store::TripleStore;
use utoipa::OpenApi;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

pub use resource_fields::backfill as backfill_field_values;
pub use resources::backfill_summaries;

use error::ApiErrorBody;

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub triple_store: Arc<TripleStore>,
}

#[derive(OpenApi)]
#[openapi(components(schemas(ApiErrorBody)))]
struct ApiDoc;

/// The public `/health` route, documented and merged separately from [`protected_router`] so the
/// Keycloak auth middleware (applied only in `main.rs`, around `protected_router`) never covers
/// it.
pub fn health_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi()).routes(routes!(health::get))
}

/// Every route this server exposes under `/api`.
///
/// Built once and shared verbatim by `main.rs` (which wraps it with the Keycloak auth middleware
/// and real `AppState` before serving it) and `src/bin/export_openapi.rs` (which only needs the
/// `OpenApi` half, never the `AppState` value).
pub fn protected_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(me::get))
        .routes(routes!(metadata_schemas::create, metadata_schemas::list))
        .routes(routes!(metadata_schemas::get_one))
        .route("/metadata-schemas/preview", post(metadata_schemas::preview))
        .route(
            "/metadata-schemas/{id}/effective-shacl",
            get(metadata_schemas::get_effective_shacl),
        )
        .routes(routes!(
            schema_drafts::get_one,
            schema_drafts::create,
            schema_drafts::update,
            schema_drafts::delete
        ))
        .routes(routes!(schema_drafts::compatibility))
        .routes(routes!(schema_versions::list, schema_versions::release))
        .routes(routes!(schema_versions::get_one))
        .routes(routes!(schema_versions::diff))
        .routes(routes!(resources::create))
        .routes(routes!(resources::create_draft))
        .routes(routes!(resources::validate))
        .routes(routes!(resources::list))
        .routes(routes!(resources::list_types))
        .routes(routes!(resources::facet_values))
        .routes(routes!(resources::facet_bounds))
        .routes(routes!(resources::used_fields))
        .route(
            "/metadata-schemas/{schema_id}/resources",
            get(resources::list_for_schema),
        )
        .routes(routes!(resources::get_one, resources::update))
        .routes(routes!(resources::publish))
        .routes(routes!(resources::link_schema, resources::unlink_schema))
}

/// The routes served under `/api` without authentication, kept apart from [`protected_router`]
/// so `main.rs` never wraps them in the Keycloak middleware.
///
/// Only the SPARQL endpoint is public: a federated catalog queries FDPs on its own behalf with no
/// user token to forward, and the triple store holds only published resources (drafts are never
/// indexed — see `rdf_index`), so anonymous read access is exactly what an FDP publishes.
/// Everything that reads or writes unpublished or owner-scoped data stays protected.
pub fn public_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().route(
        "/search/sparql",
        get(sparql::query_get).post(sparql::query_post),
    )
}
