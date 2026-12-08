//! Library crate for `metadata-point-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the exact same route topology — and derive its
//! `OpenAPI` document from it — without needing a database connection, Keycloak config, or any
//! other piece of runtime state that only `main.rs` actually has.

mod about;
pub mod dto;
pub mod error;
mod health;
mod http_cache;
mod json_errors;
mod me;
mod metadata_schemas;
mod paging;
pub mod rdf_index;
mod record_split;
mod resource_facets;
mod resource_fields;
mod resource_import;
mod resource_summary;
mod resources;
mod schema_composition;
mod schema_drafts;
mod schema_policy;
mod schema_versions;
mod sparql;
mod summary;
mod visibility;

use std::sync::Arc;

use axum::routing::{get, post};
use triple_store::TripleStore;
use utoipa::openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme};
use utoipa::{Modify, OpenApi};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

pub use about::About;
pub use json_errors::json_errors;
pub use resource_fields::backfill as backfill_field_values;
pub use resources::backfill_summaries;

use error::ApiErrorBody;

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub triple_store: Arc<TripleStore>,
    /// What one public SPARQL query may cost.
    pub sparql_limits: triple_store::QueryLimits,
    /// What this deployment says about itself, served by `GET /api/about`.
    pub about: Arc<About>,
}

/// The name of the bearer-token security scheme, referenced by every protected operation (the
/// `security` attribute below has to spell it as a literal).
const BEARER_AUTH: &str = "bearerAuth";

#[derive(OpenApi)]
#[openapi(
    components(schemas(ApiErrorBody)),
    modifiers(&BearerAuth),
    // Every operation needs a token unless it says `security(())`: the health check and the
    // public SPARQL endpoint.
    security(("bearerAuth" = []))
)]
struct ApiDoc;

/// Adds the bearer-token scheme the `OpenAPI` document's operations refer to.
struct BearerAuth;

impl Modify for BearerAuth {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        openapi
            .components
            .get_or_insert_with(Default::default)
            .add_security_scheme(
                BEARER_AUTH,
                SecurityScheme::Http(
                    HttpBuilder::new()
                        .scheme(HttpAuthScheme::Bearer)
                        .bearer_format("JWT")
                        .description(Some(
                            "An access token for this API's Keycloak client, sent as \
                             `Authorization: Bearer <token>`.",
                        ))
                        .build(),
                ),
            );
    }
}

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
        .routes(routes!(metadata_schemas::create))
        .route("/metadata-schemas/preview", post(metadata_schemas::preview))
        .routes(routes!(
            schema_drafts::get_one,
            schema_drafts::create,
            schema_drafts::update,
            schema_drafts::delete
        ))
        .routes(routes!(schema_drafts::list))
        .routes(routes!(schema_drafts::compatibility))
        .routes(routes!(schema_versions::release))
        .routes(routes!(resources::create))
        .routes(routes!(resources::create_draft))
        .routes(routes!(resource_import::outline))
        .routes(routes!(resource_import::preview))
        .routes(routes!(resource_import::import))
        .routes(routes!(resource_import::discard))
        .routes(routes!(resources::validate))
        .routes(routes!(resources::validate_edit))
        .routes(routes!(resources::update))
        .routes(routes!(resources::publish))
        .routes(routes!(resources::link_schema, resources::unlink_schema))
}

/// The routes anyone may read, signed in or not: what this Metadata Point publishes.
///
/// Published records and released schemas, never a draft of either, and never who wrote them to
/// someone not signed in (see `visibility`). `main.rs` wraps these in the optional auth middleware, so a request with
/// a token is still served as that user (their own draft record, `mine=true`, the names of
/// owners), while one without is served as an anonymous caller.
///
/// Kept apart from [`protected_router`] (which refuses a request without a valid token) and
/// [`public_router`] (which never looks at one). Everything that changes something, runs a check
/// on input the caller sends, or shows work that is not released stays protected.
pub fn open_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(metadata_schemas::list))
        .routes(routes!(metadata_schemas::get_one))
        .route(
            "/metadata-schemas/{id}/effective-shacl",
            get(metadata_schemas::get_effective_shacl),
        )
        .routes(routes!(schema_versions::list))
        .routes(routes!(schema_versions::get_one))
        .route(
            "/metadata-schemas/{schema_id}/versions/{version}/effective-shacl",
            get(schema_versions::get_effective_shacl),
        )
        .routes(routes!(schema_versions::diff))
        .routes(routes!(resources::list))
        .routes(routes!(resources::list_types))
        .routes(routes!(resources::facet_values))
        .routes(routes!(resources::facet_bounds))
        .routes(routes!(resources::used_fields))
        .route(
            "/metadata-schemas/{schema_id}/resources",
            get(resources::list_for_schema),
        )
        .routes(routes!(resources::get_one))
        .route(
            "/resources/{id}/effective-shacl",
            get(resources::get_effective_shacl),
        )
}

/// The routes served under `/api` without authentication, kept apart from [`protected_router`]
/// so `main.rs` never wraps them in the Keycloak middleware.
///
/// Only the Metadata Point's description of itself (`about`, deployment config), its aggregate counts
/// (`summary`, no record, owner or draft) and the SPARQL endpoint are public. SPARQL is open because a federated catalog queries Metadata Points on its own behalf with no
/// user token to forward, and the triple store holds only published resources (drafts are never
/// indexed — see `rdf_index`), so anonymous read access is exactly what a Metadata Point publishes.
/// Everything that reads or writes unpublished or owner-scoped data stays protected.
pub fn public_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(about::get))
        .routes(routes!(summary::get))
        .routes(routes!(sparql::query_get, sparql::query_post))
}
