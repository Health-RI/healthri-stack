//! Library crate for `po-box-server`, split out from `main.rs` so a second binary
//! (`src/bin/export_openapi.rs`) can build the same route topology, and derive its `OpenAPI`
//! document from it, without any runtime configuration.
//!
//! PO Box turns a Product Owner's conversation into Jira tickets for the Implementation Team.
//! The products and projects live in Postgres (`catalog_repository`); drafts live in the browser,
//! and a created ticket is a ticket in Jira. The decisions behind it are in `docs/po-box.md`.

pub mod adf;
pub mod anthropic;
pub mod api;
pub mod archive;
pub mod atomic_file;
pub mod catalog_loader;
pub mod catalog_postgres;
pub mod catalog_repository;
pub mod chat;
pub mod clock;
pub mod config;
pub mod connect;
pub mod context;
pub mod cors;
pub mod difficulty;
pub mod digest;
pub mod draft;
pub mod epics;
pub mod error;
pub mod github;
pub mod jira;
pub mod pii;
pub mod product_admin;
pub mod product_changes;
pub mod product_entry;
pub mod product_store;
pub mod products;
pub mod prompt;
pub mod questions;
pub mod readiness;
pub mod repomix;
pub mod retention;
pub mod role_grants;
pub mod session;
pub mod templates;
pub mod ticket_log;
pub mod tickets;
pub mod token_usage;

use std::sync::Arc;

use axum::Json;
use serde::Serialize;
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use error::ApiErrorBody;

#[derive(Debug, Clone)]
pub struct AppState {
    /// The products and projects in use, and the only place they are changed.
    pub products: Arc<product_store::ProductStore>,
    /// Who holds which role, which decides who may change the products.
    pub roles: Arc<dyn role_grants::RoleGrants>,
    /// The tickets created so far: who made which, and the memory of which attempts made one.
    pub ticket_log: Arc<dyn ticket_log::TicketLog>,
    /// The story-point values a story can have, and what each stands for.
    pub difficulty: Arc<difficulty::DifficultyMatrix>,
    /// The id of the Jira custom field story points are written to.
    pub story_points_field: Arc<str>,
    pub anthropic: Arc<anthropic::AnthropicClient>,
    /// What is known about each product from its repository, for the assistant to read.
    pub context: Arc<context::ProductContext>,
    pub jira: Arc<jira::JiraClient>,
    pub connections: Arc<atlassian_oauth::Connections>,
    pub epics: Arc<epics::EpicCache>,
    /// Who is signed in to PO Box.
    pub sessions: Arc<session::Sessions>,
    /// Where the browser is sent back to after signing in to Atlassian.
    pub client_url: Arc<url::Url>,
    /// Whether cookies are marked `Secure`: when this server is reached over https.
    pub secure_cookies: bool,
    pub created: Arc<tickets::CreatedStore>,
}

impl AppState {
    /// The client's origin as a browser writes it in `Origin`.
    #[must_use]
    pub fn client_origin(&self) -> String {
        self.client_url.origin().ascii_serialization()
    }

    /// # Errors
    ///
    /// When a client cannot be built from the configuration.
    pub fn new(
        products: product_store::ProductStore,
        roles: Arc<dyn role_grants::RoleGrants>,
        ticket_log: Arc<dyn ticket_log::TicketLog>,
        difficulty: difficulty::DifficultyMatrix,
        config: &config::Config,
    ) -> anyhow::Result<Self> {
        let jira = Arc::new(jira::JiraClient::new(&config.atlassian)?);
        let atlassian = Arc::new(atlassian_oauth::AtlassianClient::new(&config.atlassian)?);
        Ok(Self {
            products: Arc::new(products),
            roles,
            ticket_log,
            difficulty: Arc::new(difficulty),
            story_points_field: Arc::from(config.story_points_field.as_str()),
            anthropic: Arc::new(anthropic::AnthropicClient::new(&config.anthropic)?),
            context: Arc::new(context::ProductContext::new(&config.context)?),
            connections: Arc::new(atlassian_oauth::Connections::new(atlassian)),
            epics: Arc::new(epics::EpicCache::new(Arc::clone(&jira))),
            sessions: Arc::new(session::Sessions::default()),
            client_url: Arc::new(config.client_url.clone()),
            secure_cookies: config.atlassian.redirect_uri.scheme() == "https",
            jira,
            created: Arc::new(tickets::CreatedStore::default()),
        })
    }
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
/// Kept apart from [`protected_router`] so the session middleware (applied in `main.rs`) never
/// covers it. The products file is loaded before the server starts listening, so being up is
/// being healthy.
pub fn health_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi()).routes(routes!(health))
}

/// The routes a browser is sent through to sign in, mounted at the server's root.
///
/// Public on purpose: they are plain browser navigations and cannot carry a session (there is none
/// yet). `login` sends the browser to Atlassian and `callback` is where Atlassian sends it back;
/// the callback trusts nothing but its single-use `state`, which a cookie ties to the browser that
/// started the sign-in (see `connect`).
pub fn public_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .route("/oauth/atlassian/login", axum::routing::get(connect::login))
        .route(
            "/oauth/atlassian/callback",
            axum::routing::get(connect::callback),
        )
}

/// The routes under `/api`, all behind a PO Box session.
///
/// `main.rs` wraps this router with `session::require_session`, and `src/bin/export_openapi.rs`
/// only needs its `OpenApi` half.
pub fn protected_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(connect::me))
        .routes(routes!(connect::logout))
        .routes(routes!(api::list_products))
        .routes(routes!(
            product_admin::list_catalog,
            product_admin::add_catalog_entry
        ))
        .routes(routes!(product_admin::list_catalog_changes))
        .routes(routes!(
            product_admin::replace_catalog_entry,
            product_admin::remove_catalog_entry
        ))
        .routes(routes!(api::list_templates))
        .routes(routes!(api::list_difficulty_matrix))
        .routes(routes!(api::prepare_context))
        .routes(routes!(chat::chat))
        .routes(routes!(epics::list_epics))
        .routes(routes!(epics::suggest_epic))
        .routes(routes!(readiness::check_drafts))
        .routes(routes!(tickets::preview_ticket))
        .routes(routes!(tickets::create_ticket))
        .routes(routes!(connect::get_jira_connection))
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
