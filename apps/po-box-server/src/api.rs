//! The read-only routes the client needs before anything is drafted: which products exist and
//! what a ticket of each type looks like.

use axum::{
    Json,
    extract::{Path, State},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    AppState,
    context::Readiness,
    error::{ApiErrorBody, AppError},
    products::{Product, ProductKind},
    templates::{TEMPLATES, Template, TicketType},
};

/// A product or project as the client sees it. Its description is background for the assistant
/// and stays on the server.
#[derive(Debug, Serialize, ToSchema)]
pub struct ProductView {
    pub id: String,
    pub name: String,
    /// One plain line saying what it is, for the menu.
    pub summary: String,
    /// Whether this is one repository or a project of several; the client lists the two apart.
    pub kind: ProductKind,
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
            summary: product.summary.clone(),
            kind: product.kind,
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

/// A story-point value a Product Owner can choose.
#[derive(Debug, Serialize, ToSchema)]
pub struct PointValue {
    pub points: u32,
}

/// `GET /api/difficulty-matrix`: the story-point values, from the fewest points to the most.
///
/// How many moving parts each stands for is how the server estimates and is not sent. A short
/// fixed list, so it is not paged.
///
/// Needs a session, which the middleware in front of every `/api` route checks.
#[utoipa::path(
    get,
    path = "/difficulty-matrix",
    operation_id = "list_difficulty_matrix",
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<PointValue>),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
    )
)]
pub async fn list_difficulty_matrix(State(state): State<AppState>) -> Json<Vec<PointValue>> {
    Json(
        state
            .difficulty
            .levels()
            .iter()
            .map(|level| PointValue {
                points: level.points,
            })
            .collect(),
    )
}

/// Whether a product's background text is ready to chat with.
#[derive(Debug, Serialize, ToSchema)]
pub struct ContextStatus {
    /// `ready` also covers a check or build that failed: the chat goes on with the earlier text.
    pub state: Readiness,
}

/// `POST /api/products/{id}/context/prepare`: gets a product's background text ready for a chat.
///
/// The client calls it when a chat is opened. If the product's repository has not been looked at
/// for a day (`PRODUCT_CONTEXT_CHECK_SECS`) the server asks GitHub which commit it is at and, when
/// that is not the commit the held text was built from, starts building the text again in the
/// background. It answers at once, never waiting for the build: `building` means "ask again in a
/// moment" (the client says "Building context" meanwhile and does not let a first message through),
/// `ready` means go ahead. Asking while a build runs, from this chat or another person's, starts
/// no second build. A check or build that fails answers `ready`: the chat goes on with the
/// earlier text.
///
/// # Errors
///
/// 401 without a session, 404 for an unknown product.
#[utoipa::path(
    post,
    path = "/products/{id}/context/prepare",
    operation_id = "prepare_context",
    params(("id" = String, Path, description = "The product's id")),
    responses(
        (status = axum::http::StatusCode::OK, body = ContextStatus),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
    )
)]
pub async fn prepare_context(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ContextStatus>, AppError> {
    let product = state.products.get(&id).ok_or(AppError::UnknownProduct)?;
    let readiness = state.context.prepare(product).await;
    Ok(Json(ContextStatus { state: readiness }))
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use atlassian_oauth::{AtlassianConfig, Secret};
    use url::Url;

    use super::*;
    use crate::{
        config::{AnthropicConfig, Config, ContextConfig, GitHubConfig},
        products::ProductCatalog,
    };

    const PRODUCTS: &str = r#"{"products": [{
        "id": "a", "name": "A", "summary": "s", "description": "private background",
        "jira": {"project_key": "IMPL", "board_id": 41, "issue_types": {"task": "Task", "bug": "Bug"}}
    }]}"#;

    // These routes never call out, so the clients point at an address nothing listens on.
    fn state() -> AppState {
        let nowhere = Url::parse("http://127.0.0.1:9").expect("valid");
        let config = Config {
            context: ContextConfig {
                github: GitHubConfig {
                    api_base_url: nowhere.clone(),
                    archive_base_url: nowhere.clone(),
                },
                dir: std::env::temp_dir(),
                check_interval: std::time::Duration::from_secs(3600),
                // Looked for when the state is built, but never run: these routes build no text.
                node_bin: "/bin/sh".into(),
                repomix_entry: concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/tests/support/fake-repomix.sh"
                )
                .into(),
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
            story_points_field: "customfield_10016".to_owned(),
        };
        let difficulty = crate::difficulty::DifficultyMatrix::from_json(
            r#"{"levels": [{"points": 3, "moving_parts": {"min": 2}}, {"points": 1, "moving_parts": {"min": 1, "max": 1}}]}"#,
        )
        .expect("valid");
        AppState::new(
            ProductCatalog::from_json(PRODUCTS).expect("valid"),
            difficulty,
            &config,
        )
        .expect("builds")
    }

    #[tokio::test]
    async fn lists_only_the_point_values_from_the_fewest_to_the_most() {
        let Json(levels) = list_difficulty_matrix(State(state())).await;
        let listed: Vec<u32> = levels.iter().map(|level| level.points).collect();
        assert_eq!(listed, [1, 3]);
    }

    #[tokio::test]
    async fn lists_products_with_the_ticket_types_their_project_supports() {
        let Json(products) = list_products(State(state())).await;
        assert_eq!(products.len(), 1);
        assert_eq!(products[0].project_key, "IMPL");
        assert_eq!(products[0].board_id, 41);
        assert_eq!(products[0].kind, ProductKind::Product);
        assert_eq!(products[0].summary, "s");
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
