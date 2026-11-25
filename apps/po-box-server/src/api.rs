//! The read-only routes the client needs before anything is drafted: which products exist and
//! what a ticket of each type looks like.

use auth_core::Principal;
use axum::{Json, extract::State};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    AppState,
    access::require_product_owner,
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
/// # Errors
///
/// A 403 when the caller is not a Product Owner.
#[utoipa::path(
    get,
    path = "/products",
    operation_id = "list_products",
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<ProductView>),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
    )
)]
pub async fn list_products(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Vec<ProductView>>, AppError> {
    require_product_owner(&principal)?;
    Ok(Json(
        state.products.all().iter().map(ProductView::from).collect(),
    ))
}

/// `GET /api/templates`: the structure of each ticket type.
///
/// # Errors
///
/// A 403 when the caller is not a Product Owner.
#[utoipa::path(
    get,
    path = "/templates",
    operation_id = "list_templates",
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<Template>),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
    )
)]
pub async fn list_templates(principal: Principal) -> Result<Json<&'static [Template]>, AppError> {
    require_product_owner(&principal)?;
    Ok(Json(&TEMPLATES))
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use std::collections::HashSet;

    use url::Url;

    use super::*;
    use crate::{
        access::ROLE_PRODUCT_OWNER,
        config::{AnthropicConfig, AtlassianConfig, Config, Secret},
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
                client_url: nowhere,
            },
        };
        AppState::new(ProductCatalog::from_json(PRODUCTS).expect("valid"), &config).expect("builds")
    }

    fn principal(roles: &[&str]) -> Principal {
        Principal {
            subject: "s".to_owned(),
            email: None,
            display_name: None,
            roles: roles
                .iter()
                .map(|r| (*r).to_owned())
                .collect::<HashSet<_>>(),
        }
    }

    #[tokio::test]
    async fn lists_products_with_the_ticket_types_their_project_supports() {
        let Json(products) = list_products(State(state()), principal(&[ROLE_PRODUCT_OWNER]))
            .await
            .expect("allowed");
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
        let Json(products) = list_products(State(state()), principal(&[ROLE_PRODUCT_OWNER]))
            .await
            .expect("allowed");
        let json = serde_json::to_string(&products).expect("serializes");
        assert!(!json.contains("private background"));
    }

    #[tokio::test]
    async fn refuses_products_and_templates_to_someone_without_the_role() {
        assert!(list_products(State(state()), principal(&[])).await.is_err());
        assert!(list_templates(principal(&[])).await.is_err());
    }

    #[tokio::test]
    async fn serves_all_four_templates() {
        let Json(templates) = list_templates(principal(&[ROLE_PRODUCT_OWNER]))
            .await
            .expect("allowed");
        assert_eq!(templates.len(), 4);
    }
}
