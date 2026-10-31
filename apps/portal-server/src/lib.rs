//! Library crate for `portal-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the exact same route topology — and derive its
//! `OpenAPI` document from it — without needing the content directory, Keycloak config, or any
//! other piece of runtime state that only `main.rs` actually has.
//!
//! The server holds no database: the portal's content is a set of static files (see
//! [`store::ContentStore`]) and the server's job is to serve them as a typed API plus the assets
//! they refer to.

pub mod api;
pub mod error;
pub mod model;
pub mod store;

use std::sync::Arc;

use auth_core::Principal;
use axum::Json;
use serde::Serialize;
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use error::ApiErrorBody;

#[derive(Debug, Clone)]
pub struct AppState {
    pub content: Arc<store::ContentStore>,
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
}

/// `GET /health`'s response shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct HealthStatus {
    status: Status,
}

#[derive(OpenApi)]
#[openapi(components(schemas(ApiErrorBody)))]
struct ApiDoc;

/// The public `/health` route.
///
/// Documented and merged separately from [`protected_router`] so the Keycloak auth middleware
/// (applied only in `main.rs`, around `protected_router`) never covers it. The content is fully
/// loaded before the server starts listening, so being up is being healthy.
pub fn health_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi()).routes(routes!(health))
}

/// The content routes under `/api`, open to everyone: the portal is a public site.
pub fn public_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(api::get_site))
        .routes(routes!(api::get_service_overview))
        .routes(routes!(api::get_page))
        .routes(routes!(api::get_not_found_page))
}

/// The routes under `/api` that need a valid Keycloak token.
///
/// Built once and shared verbatim by `main.rs` (which wraps it with the Keycloak auth middleware
/// and real `AppState` before serving it) and `src/bin/export_openapi.rs` (which only needs the
/// `OpenApi` half).
pub fn protected_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(me))
}

#[utoipa::path(
    get,
    path = "/health",
    operation_id = "health",
    responses((status = axum::http::StatusCode::OK, body = HealthStatus))
)]
async fn health() -> Json<HealthStatus> {
    Json(HealthStatus { status: Status::Ok })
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
