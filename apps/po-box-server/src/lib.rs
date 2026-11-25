//! Library crate for `po-box-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the same route topology, and derive its `OpenAPI`
//! document from it, without any runtime configuration.
//!
//! PO Box turns a Product Owner's conversation into Jira tickets for the Implementation Team.
//! The server keeps no database: drafts live in the browser, and a created ticket is a ticket in
//! Jira. The decisions behind it are in `docs/po-box.md`.

pub mod access;
pub mod adf;
pub mod anthropic;
pub mod api;
pub mod atlassian;
pub mod chat;
pub mod config;
pub mod connect;
pub mod connections;
pub mod draft;
pub mod epics;
pub mod error;
pub mod jira;
pub mod pii;
pub mod products;
pub mod prompt;
pub mod templates;
pub mod tickets;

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
    pub products: Arc<products::ProductCatalog>,
    pub anthropic: Arc<anthropic::AnthropicClient>,
    pub jira: Arc<jira::JiraClient>,
    pub connections: Arc<connections::Connections>,
    pub epics: Arc<epics::EpicCache>,
    /// Where the browser is sent back to after signing in to Atlassian.
    pub client_url: Arc<url::Url>,
    pub created: Arc<tickets::CreatedStore>,
}

impl AppState {
    /// # Errors
    ///
    /// When a client cannot be built from the configuration.
    pub fn new(
        products: products::ProductCatalog,
        config: &config::Config,
    ) -> anyhow::Result<Self> {
        let jira = Arc::new(jira::JiraClient::new(&config.atlassian)?);
        let atlassian = Arc::new(atlassian::AtlassianClient::new(&config.atlassian)?);
        Ok(Self {
            products: Arc::new(products),
            anthropic: Arc::new(anthropic::AnthropicClient::new(&config.anthropic)?),
            connections: Arc::new(connections::Connections::new(atlassian)),
            epics: Arc::new(epics::EpicCache::new(Arc::clone(&jira))),
            client_url: Arc::new(config.atlassian.client_url.clone()),
            jira,
            created: Arc::new(tickets::CreatedStore::default()),
        })
    }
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
/// Kept apart from [`protected_router`] so the Keycloak middleware (applied in `main.rs`) never
/// covers it. The products file is loaded before the server starts listening, so being up is
/// being healthy.
pub fn health_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi()).routes(routes!(health))
}

/// The route Atlassian sends the browser back to after the consent screen.
///
/// Public on purpose: it is a plain browser redirect and cannot carry a Keycloak token. It trusts
/// nothing but its single-use `state` (see `connect`). `main.rs` mounts it at the server's root,
/// outside `/api` and outside the Keycloak middleware.
pub fn public_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().route(
        "/oauth/atlassian/callback",
        axum::routing::get(connect::callback),
    )
}

/// The routes under `/api`, all behind a valid Keycloak token.
///
/// `main.rs` wraps this router with the middleware, and `src/bin/export_openapi.rs` only needs its
/// `OpenApi` half.
pub fn protected_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(me))
        .routes(routes!(api::list_products))
        .routes(routes!(api::list_templates))
        .routes(routes!(chat::chat))
        .routes(routes!(epics::list_epics))
        .routes(routes!(epics::suggest_epic))
        .routes(routes!(tickets::preview_ticket))
        .routes(routes!(tickets::create_ticket))
        .routes(routes!(
            connect::get_jira_connection,
            connect::disconnect_jira
        ))
        .routes(routes!(connect::authorize_jira))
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
