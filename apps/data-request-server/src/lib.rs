//! Library crate for `data-request-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the exact same route topology, and derive its `OpenAPI`
//! document from it, without Keycloak config, a Dataverse connection, or any other runtime state
//! only `main.rs` has.
//!
//! This server keeps no database of its own: Dataverse is the system of record (see
//! `docs/development/data-request/index.md`), and it is a backend for the Angular client that checks who is
//! asking, validates what they send, and reads and writes requests there on their behalf.

pub mod access;
pub mod attachment;
pub mod attachments;
pub mod catalog;
pub mod comment;
pub mod comments;
pub mod dataset;
pub mod datasets;
pub mod error;
pub mod request;
pub mod requests;
pub mod schema;
pub mod sections;
pub mod store;
pub mod validation;

use std::sync::Arc;

use auth_core::Principal;
use axum::Json;
use serde::Serialize;
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use catalog::DatasetCatalog;
use error::{ApiErrorBody, ValidationErrorBody};
use store::{CaseStore, ContactDirectory};

#[derive(Debug, Clone)]
pub struct AppState {
    pub store: Arc<dyn CaseStore>,
    pub contacts: Arc<dyn ContactDirectory>,
    pub datasets: Arc<dyn DatasetCatalog>,
}

/// `GET /api/me`'s response shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct Me {
    sub: String,
    preferred_username: Option<String>,
    email: Option<String>,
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
#[openapi(components(schemas(ApiErrorBody, ValidationErrorBody)))]
struct ApiDoc;

/// The public `/health` route.
///
/// Documented and merged separately from [`protected_router`] so the Keycloak auth middleware
/// (applied only in `main.rs`) never covers it. It reports that the
/// process is up; it deliberately doesn't call Dataverse, so a Dataverse outage can't make an
/// orchestrator restart a server that is fine.
pub fn health_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi()).routes(routes!(health))
}

/// Every route this server exposes under `/api`, all of which need a signed-in user.
pub fn protected_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(me))
        .routes(routes!(datasets::resolve))
        .routes(routes!(requests::create, requests::list_mine))
        .routes(routes!(requests::list_assigned))
        .routes(routes!(requests::get_one))
        .routes(routes!(requests::save_requestor))
        .routes(routes!(requests::save_project))
        .routes(routes!(requests::save_approvals))
        .routes(routes!(requests::save_spe))
        .routes(routes!(requests::save_confirmation))
        .routes(routes!(requests::submit))
        .routes(routes!(comments::list, comments::add))
        .routes(routes!(
            attachments::upload,
            attachments::download,
            attachments::remove
        ))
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
    Json(Me {
        sub: principal.subject,
        preferred_username: principal.display_name,
        email: principal.email,
    })
}
