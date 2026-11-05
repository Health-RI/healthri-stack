//! Library crate for `federated-catalog-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the exact same route topology — and derive its
//! `OpenAPI` document from it — without needing a database connection, Keycloak config, or any
//! other piece of runtime state that only `main.rs` actually has.

pub mod compile;
pub mod error;
pub mod facet_values;
pub mod federation;
pub mod fields;
pub mod health;
pub mod search;
pub mod search_fields;
pub mod sources;
pub mod sparql_results;

use auth_core::Principal;
use axum::Json;
use axum::extract::State;
use axum::routing::post;
use moka::future::Cache;
use serde::Serialize;
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use error::ApiErrorBody;
use federation::CatalogOperation;

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub federation: std::sync::Arc<federation::FederationEngine>,
    /// Keyed by the ids of the active sources, so a changed source set is never answered from
    /// an older result.
    pub fields_cache: Cache<Vec<uuid::Uuid>, search_fields::SearchFieldsResponse>,
    /// This instance's own externally-reachable base URL: the fixed catalog IRI embedded in
    /// every federated query, and this node's own identity when detecting federation cycles.
    pub public_base_url: String,
    pub federation_max_hops: u32,
    /// Default and ceiling for how many datasets one source may contribute to a search.
    pub federation_max_results_per_source: u32,
}

/// `GET /api/me`'s response shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct Me {
    sub: String,
    preferred_username: Option<String>,
    email: Option<String>,
    roles: Vec<String>,
}

/// The value of [`HealthStatus`]'s `status` field.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Ok,
    Degraded,
}

/// `GET /health`'s response shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct HealthStatus {
    status: Status,
}

#[derive(OpenApi)]
#[openapi(components(schemas(ApiErrorBody)))]
struct ApiDoc;

/// The public `/health` route, documented and merged separately from [`protected_router`] so the
/// Keycloak auth middleware (applied only in `main.rs`, around `protected_router`) never covers
/// it.
pub fn health_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi()).routes(routes!(health))
}

/// Every route this server exposes under `/api`.
///
/// Built once and shared verbatim by `main.rs` (which wraps it with the Keycloak auth middleware
/// and real `AppState` before serving it) and `src/bin/export_openapi.rs` (which only needs the
/// `OpenApi` half, never the `AppState` value).
pub fn protected_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(me))
        .routes(routes!(sources::list, sources::create))
        .routes(routes!(sources::update, sources::delete))
        .routes(routes!(health::check_one))
        .routes(routes!(health::check_all))
        .routes(routes!(search::search))
        .routes(routes!(search_fields::search_fields))
        .routes(routes!(facet_values::facet_values))
}

/// The routes served under `/api` without authentication, kept apart from [`protected_router`]
/// so `main.rs` never wraps them in the Keycloak middleware.
///
/// These are what another catalog calls when this one is its source: it has no user token to
/// send, exactly as this catalog has none for a FAIR Data Point's public SPARQL endpoint. They are
/// a private protocol between catalogs, so they stay out of the `OpenAPI` document. Each request
/// is validated and bounded like a user's (see [`compile`]), and the hop budget and path it
/// carries keep catalogs registered with each other from looping.
pub fn public_router() -> OpenApiRouter<AppState> {
    let federation = |operation: CatalogOperation| format!("/federation/{}", operation.segment());
    OpenApiRouter::new()
        .route(
            &federation(CatalogOperation::Search),
            post(search::federation_search),
        )
        .route(
            &federation(CatalogOperation::Fields),
            post(search_fields::federation_fields),
        )
        .route(
            &federation(CatalogOperation::FacetValues),
            post(facet_values::federation_facet_values),
        )
}

#[utoipa::path(
    get,
    path = "/health",
    operation_id = "health",
    responses((status = axum::http::StatusCode::OK, body = HealthStatus))
)]
async fn health(State(state): State<AppState>) -> Json<HealthStatus> {
    let db_ok = sqlx::query("SELECT 1").execute(&state.db).await.is_ok();
    Json(HealthStatus {
        status: if db_ok { Status::Ok } else { Status::Degraded },
    })
}

#[utoipa::path(
    get,
    path = "/me",
    operation_id = "me",
    responses((status = axum::http::StatusCode::OK, body = Me))
)]
async fn me(principal: Principal) -> Json<Me> {
    let mut roles: Vec<String> = principal.roles.into_iter().collect();
    roles.sort_unstable();
    Json(Me {
        sub: principal.subject,
        preferred_username: principal.display_name,
        email: principal.email,
        roles,
    })
}
