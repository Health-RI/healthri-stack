//! The comment endpoints: a request's requester and the provider it is assigned to talk here.
//!
//! Both may read and write at any stage, a draft included: unlike editing a request, talking
//! about one is not something a submission closes. Anyone else gets the same 404 as for a missing
//! request.
//!
//! Each handler's possible errors are its `#[utoipa::path]` responses, so none repeats them in a
//! `# Errors` section.
#![allow(clippy::missing_errors_doc)]

use auth_core::Principal;
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use uuid::Uuid;

use crate::AppState;
use crate::comment::{Comment, NewComment};
use crate::error::{ApiErrorBody, AppError, ValidationErrorBody};
use crate::requests::load;

/// What a comment from someone with no name to show is signed with.
const AUTHOR_UNKNOWN: &str = "Unknown";

#[utoipa::path(
    get,
    path = "/requests/{id}/comments",
    operation_id = "list_comments",
    params(("id" = Uuid, Path, description = "The request's id")),
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<Comment>),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
    )
)]
pub async fn list(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Comment>>, AppError> {
    load(&state, &principal, id).await?;
    Ok(Json(state.store.comments(id).await?))
}

#[utoipa::path(
    post,
    path = "/requests/{id}/comments",
    operation_id = "add_comment",
    params(("id" = Uuid, Path, description = "The request's id")),
    request_body = NewComment,
    responses(
        (status = axum::http::StatusCode::CREATED, body = Comment),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn add(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    Json(body): Json<NewComment>,
) -> Result<(StatusCode, Json<Comment>), AppError> {
    load(&state, &principal, id).await?;
    let problems = body.check();
    if !problems.is_empty() {
        return Err(AppError::Invalid(problems));
    }
    let author = principal.display_name.as_deref().unwrap_or(AUTHOR_UNKNOWN);
    let comment = state.store.comment(id, author, &body.text).await?;
    Ok((StatusCode::CREATED, Json(comment)))
}
