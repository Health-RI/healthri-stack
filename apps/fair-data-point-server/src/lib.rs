//! Library crate for `fair-data-point-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the exact same route topology — and derive its
//! `OpenAPI` document from it — without needing a database connection, Keycloak config, or any
//! other piece of runtime state that only `main.rs` actually has.

pub mod dto;
pub mod error;
mod metadata_schemas;
pub mod rdf_index;
mod resources;
mod schema_composition;
mod schema_drafts;
mod schema_versions;
mod sparql;

use std::sync::Arc;

use auth_core::Principal;
use axum::Json;
use axum::extract::State;
use axum::routing::{get, post};
use serde::Serialize;
use triple_store::TripleStore;
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use error::ApiErrorBody;

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub triple_store: Arc<TripleStore>,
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
        .route(
            "/metadata-schemas/{schema_id}/resources",
            post(resources::submit),
        )
        .route(
            "/metadata-schemas/{schema_id}/resources/draft",
            post(resources::create_draft),
        )
        .route(
            "/metadata-schemas/{schema_id}/resources",
            get(resources::list_for_schema),
        )
        .routes(routes!(resources::validate))
        .routes(routes!(resources::get_one, resources::update))
        .route("/resources/{id}/publish", post(resources::publish))
        .route(
            "/search/sparql",
            get(sparql::query_get).post(sparql::query_post),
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
