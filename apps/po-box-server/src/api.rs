//! The read-only routes the client needs before anything is drafted: which products exist and
//! what a ticket of each type looks like.

use std::time::Instant;

use axum::{Json, extract::State, http::StatusCode};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    AppState,
    error::{ApiErrorBody, AppError},
    products::Product,
    templates::{TEMPLATES, Template, TicketType},
};

/// A product as the client sees it. The product's description is background for the assistant
/// and stays on the server.
#[derive(Debug, Serialize, ToSchema)]
pub struct ProductView {
    pub id: String,
    pub name: String,
    pub project_key: String,
    pub board_id: u64,
    /// The ticket types this product's Jira project can take.
    pub ticket_types: Vec<TicketType>,
}

impl From<&Product> for ProductView {
    fn from(product: &Product) -> Self {
        Self {
            id: product.id.clone(),
            name: product.name.clone(),
            project_key: product.jira.project_key.clone(),
            board_id: product.jira.board_id,
            ticket_types: product.jira.issue_types.supported(),
        }
    }
}

/// `GET /api/products`: every configured product.
///
/// Needs a session, which the middleware in front of every `/api` route checks.
#[utoipa::path(
    get,
    path = "/products",
    operation_id = "list_products",
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<ProductView>),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
    )
)]
pub async fn list_products(State(state): State<AppState>) -> Json<Vec<ProductView>> {
    Json(state.products.all().iter().map(ProductView::from).collect())
}

/// `GET /api/templates`: the structure of each ticket type.
///
/// Needs a session, which the middleware in front of every `/api` route checks.
#[utoipa::path(
    get,
    path = "/templates",
    operation_id = "list_templates",
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<Template>),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
    )
)]
pub async fn list_templates() -> Json<&'static [Template]> {
    Json(&TEMPLATES)
}

/// `POST /api/context/refresh`: fetches every product's repository text again now.
///
/// That is instead of waiting for the daily refresh. Anyone signed in may ask, at most once every
/// five minutes (for everyone together), so it cannot be used to keep GitHub busy.
///
/// # Errors
///
/// 401 without a session, 429 when a refresh was asked for less than five minutes ago, 502 when
/// GitHub could not be reached for some product (the text held before is kept for it).
#[utoipa::path(
    post,
    path = "/context/refresh",
    operation_id = "refresh_context",
    responses(
        (status = axum::http::StatusCode::NO_CONTENT),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::TOO_MANY_REQUESTS, body = ApiErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn refresh_context(State(state): State<AppState>) -> Result<StatusCode, AppError> {
    state
        .context
        .claim_requested_refresh(Instant::now())
        .map_err(|_| AppError::RefreshTooSoon)?;
    if state.context.refresh_all(&state.products).await.failed > 0 {
        return Err(AppError::ContextUnavailable);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use atlassian_oauth::{AtlassianConfig, Secret};
    use url::Url;

    use super::*;
    use crate::{
        config::{AnthropicConfig, Config, ContextConfig},
        products::ProductCatalog,
    };

    const PRODUCTS: &str = r#"{"products": [{
        "id": "a", "name": "A", "description": "private background",
        "jira": {"project_key": "IMPL", "board_id": 41, "issue_types": {"task": "Task", "bug": "Bug"}}
    }]}"#;

    // These routes never call out, so the clients point at an address nothing listens on.
    fn state() -> AppState {
        let nowhere = Url::parse("http://127.0.0.1:9").expect("valid");
        let config = Config {
            context: ContextConfig {
                base_url: nowhere.clone(),
                api_base_url: nowhere.clone(),
                dir: std::env::temp_dir(),
                refresh_interval: std::time::Duration::from_secs(3600),
            },
            anthropic: AnthropicConfig {
                base_url: nowhere.clone(),
                api_key: Secret::new("test".to_owned()),
                model: "m".to_owned(),
                effort: "medium".to_owned(),
                max_tokens: 1,
            },
            atlassian: AtlassianConfig {
                site_url: nowhere.clone(),
                auth_base_url: nowhere.clone(),
                api_base_url: nowhere.clone(),
                client_id: "c".to_owned(),
                client_secret: Secret::new("s".to_owned()),
                redirect_uri: nowhere.join("cb").expect("valid"),
                scopes: "read:jira-work".to_owned(),
            },
            client_url: nowhere,
        };
        AppState::new(ProductCatalog::from_json(PRODUCTS).expect("valid"), &config).expect("builds")
    }

    #[tokio::test]
    async fn lists_products_with_the_ticket_types_their_project_supports() {
        let Json(products) = list_products(State(state())).await;
        assert_eq!(products.len(), 1);
        assert_eq!(products[0].project_key, "IMPL");
        assert_eq!(products[0].board_id, 41);
        assert_eq!(
            products[0].ticket_types,
            vec![TicketType::Task, TicketType::Bug]
        );
    }

    #[tokio::test]
    async fn never_exposes_the_description_to_the_client() {
        let Json(products) = list_products(State(state())).await;
        let json = serde_json::to_string(&products).expect("serializes");
        assert!(!json.contains("private background"));
    }

    #[tokio::test]
    async fn serves_all_four_templates() {
        let Json(templates) = list_templates().await;
        assert_eq!(templates.len(), 4);
    }
}
