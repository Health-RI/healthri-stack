//! Whether each draft could be created as it stands, for the client's drafts overview.
//!
//! `POST /drafts/check` takes the conversation's drafts and answers, per draft, whether it is
//! ready and what still stands in the way, with the same rule that creating a ticket applies
//! ([`Draft::problems`]): the client never decides readiness itself, it shows this answer. Unlike
//! `POST /tickets/preview` it needs no epic and no Jira call, so it can run whenever a draft
//! changes, for all drafts at once. The epic is chosen at the create step and checked there.

use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    AppState,
    chat::{MAX_DRAFTS, MAX_DRAFTS_CHARS},
    difficulty::DifficultyMatrix,
    draft::Draft,
    error::{ApiErrorBody, AppError},
    products::Product,
};

#[derive(Debug, Deserialize, ToSchema)]
pub struct DraftsCheckRequest {
    pub product_id: String,
    /// The conversation's drafts; at most as many as a conversation can hold, so this is a
    /// bounded list and not paged.
    pub drafts: Vec<Draft>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DraftReadiness {
    /// The draft's id, as sent.
    pub id: String,
    /// Whether it could be created now, once an epic is chosen.
    pub ready: bool,
    /// What still stands in the way, in words for the Product Owner; empty when ready.
    pub problems: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DraftsCheck {
    /// One entry per draft, in the order sent.
    pub drafts: Vec<DraftReadiness>,
}

/// The readiness of each draft for `product`, in order.
#[must_use]
pub fn check_all(
    product: &Product,
    matrix: &DifficultyMatrix,
    drafts: Vec<Draft>,
) -> Vec<DraftReadiness> {
    drafts
        .into_iter()
        .map(|draft| {
            let id = draft.id.clone();
            let draft = draft.normalized();
            let mut problems = draft.problems(product);
            problems.extend(draft.points_problems(matrix));
            DraftReadiness {
                id,
                ready: problems.is_empty(),
                problems,
            }
        })
        .collect()
}

/// `POST /api/drafts/check`: whether each draft is ready to create, and what is missing.
///
/// # Errors
///
/// 401 without a session, 404 for an unknown product, 422 for more drafts, or longer ones, than
/// a conversation can hold.
#[utoipa::path(
    post,
    path = "/drafts/check",
    operation_id = "check_drafts",
    request_body = DraftsCheckRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = DraftsCheck),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
    )
)]
pub async fn check_drafts(
    State(state): State<AppState>,
    Json(request): Json<DraftsCheckRequest>,
) -> Result<Json<DraftsCheck>, AppError> {
    let product = state
        .products
        .get(&request.product_id)
        .ok_or(AppError::UnknownProduct)?;
    if request.drafts.len() > MAX_DRAFTS {
        return Err(AppError::InvalidRequest(
            "There are too many drafts: create or remove some first".to_owned(),
        ));
    }
    let size = serde_json::to_string(&request.drafts).map_or(usize::MAX, |json| json.len());
    if size > MAX_DRAFTS_CHARS {
        return Err(AppError::InvalidRequest(
            "The drafts are too long".to_owned(),
        ));
    }
    Ok(Json(DraftsCheck {
        drafts: check_all(product, &state.difficulty, request.drafts),
    }))
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use crate::{draft::DraftField, products::ProductCatalog, templates::TicketType};

    const PRODUCTS: &str = r#"{"products": [{"id": "a", "name": "Alpha", "summary": "s", "description": "Does alpha things.",
        "jira": {"project_key": "IMPL", "board_id": 41,
                 "issue_types": {"task": "Task", "bug": "Bug"}}}]}"#;

    fn field(key: &str, text: &str, items: &[&str]) -> DraftField {
        DraftField {
            key: key.to_owned(),
            text: text.to_owned(),
            items: items.iter().map(|item| (*item).to_owned()).collect(),
        }
    }

    fn matrix() -> DifficultyMatrix {
        DifficultyMatrix::from_json(
            r#"{"levels": [{"points": 3, "moving_parts": {"min": 1, "max": 2}}, {"points": 5, "moving_parts": {"min": 3}}]}"#,
        )
        .expect("valid")
    }

    fn task(id: &str, context: &str) -> Draft {
        Draft {
            id: id.to_owned(),
            ticket_type: TicketType::Task,
            title: "Move the catalogue".to_owned(),
            to_be_refined: false,
            story_points: None,
            fields: vec![
                field("context", context, &[]),
                field("todo", "", &["Do it"]),
                field("dependencies", "", &["N/A"]),
                field("out_of_scope", "", &["Nothing else"]),
            ],
        }
    }

    #[test]
    fn says_per_draft_whether_it_is_ready_and_what_is_missing_in_the_order_sent() {
        let catalog = ProductCatalog::from_json(PRODUCTS).expect("valid");
        let product = catalog.get("a").expect("exists");
        let checks = check_all(
            product,
            &matrix(),
            vec![
                task("d1", "Before the release."),
                task("d2", "TBC: which release"),
            ],
        );

        assert_eq!(checks[0].id, "d1");
        assert!(checks[0].ready);
        assert!(checks[0].problems.is_empty());
        assert_eq!(checks[1].id, "d2");
        assert!(!checks[1].ready);
        assert!(checks[1].problems[0].contains("Context still has a TBC"));
    }

    #[test]
    fn a_type_the_project_cannot_take_is_not_ready() {
        let catalog = ProductCatalog::from_json(PRODUCTS).expect("valid");
        let product = catalog.get("a").expect("exists");
        let mut spike = task("d1", "Before the release.");
        spike.ticket_type = TicketType::Spike;

        let checks = check_all(product, &matrix(), vec![spike]);

        assert!(!checks[0].ready);
        assert!(
            checks[0]
                .problems
                .iter()
                .any(|p| p.contains("no spike issue type"))
        );
    }

    #[test]
    fn story_points_that_are_not_in_the_matrix_make_a_story_not_ready() {
        use crate::draft::StoryPoints;
        let catalog = ProductCatalog::from_json(PRODUCTS).expect("valid");
        let product = catalog.get("a").expect("exists");
        let story = |value| {
            let mut draft = task("d1", "Before the release.");
            draft.ticket_type = TicketType::Story;
            draft.story_points = Some(StoryPoints {
                value,
                reason: None,
            });
            draft
        };

        // Whether the story is otherwise ready is not the point: the points are named when wrong.
        let wrong = check_all(product, &matrix(), vec![story(4)]);
        assert!(
            wrong[0]
                .problems
                .iter()
                .any(|p| p.contains("4 story points"))
        );
        let fine = check_all(product, &matrix(), vec![story(5)]);
        assert!(!fine[0].problems.iter().any(|p| p.contains("story points")));
    }
}
