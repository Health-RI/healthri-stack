//! The request endpoints.
//!
//! Handlers decide *who* may do what (see [`crate::access`]) and *whether the input is acceptable*
//! (see [`crate::sections`]); where requests are kept is [`crate::store`]'s business alone.
//!
//! Each handler's possible errors are its `#[utoipa::path]` responses, which is where the API's
//! callers read them, so none repeats them in a `# Errors` section.
#![allow(clippy::missing_errors_doc)]

use auth_core::Principal;
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::access::{self, Relation};
use crate::error::{ApiErrorBody, AppError, ValidationErrorBody};
use crate::request::{
    Case, ContactId, DatasetRef, Request, RequestStatus, RequestSummary, SectionUpdate,
};
use crate::sections::{
    ApprovalsSection, ConfirmationSection, ProjectSection, RequestorSection, SpeSection,
};
use crate::validation::{FieldError, Problems, SHORT_TEXT_MAX_CHARS};

/// `POST /api/requests`'s body.
///
/// The dataset's identifier and title come from the caller for now. Step 5 of the plan replaces
/// that with the server resolving the identifier in the catalog and taking the title from there.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateRequest {
    pub dataset: DatasetRef,
}

impl CreateRequest {
    fn check(&self) -> Vec<FieldError> {
        let mut problems = Problems::new("dataset");
        problems.required_text("identifier", Some(&self.dataset.identifier));
        problems.max_chars(
            "identifier",
            Some(&self.dataset.identifier),
            SHORT_TEXT_MAX_CHARS,
        );
        problems.max_chars("title", self.dataset.title.as_deref(), SHORT_TEXT_MAX_CHARS);
        problems.into_vec()
    }
}

async fn contact(state: &AppState, principal: &Principal) -> Result<ContactId, AppError> {
    Ok(state.contacts.resolve(principal).await?)
}

/// The case, if `principal` may know it exists, and how they relate to it. A request someone else
/// owns answers exactly like one that doesn't exist.
async fn load(
    state: &AppState,
    principal: &Principal,
    id: Uuid,
) -> Result<(Case, Relation), AppError> {
    let contact = contact(state, principal).await?;
    let case = state.store.get(id).await?.ok_or(AppError::NotFound)?;
    let relation = access::relation(contact, &case).ok_or(AppError::NotFound)?;
    Ok((case, relation))
}

/// As [`load`], and the requester must be allowed to change it: theirs, and still a draft.
async fn load_for_edit(
    state: &AppState,
    principal: &Principal,
    id: Uuid,
) -> Result<Case, AppError> {
    let (case, relation) = load(state, principal, id).await?;
    if !relation.may_edit() {
        return Err(AppError::Forbidden);
    }
    if case.request.status == RequestStatus::Submitted {
        return Err(AppError::Submitted);
    }
    Ok(case)
}

/// The request as its requester now sees it: only a requester gets this far, so it is theirs.
async fn reread(state: &AppState, id: Uuid) -> Result<Request, AppError> {
    Ok(state
        .store
        .get(id)
        .await?
        .ok_or(AppError::NotFound)?
        .request
        .for_caller(true))
}

async fn save_section(
    state: &AppState,
    principal: &Principal,
    id: Uuid,
    update: SectionUpdate,
    problems: Vec<FieldError>,
) -> Result<Json<Request>, AppError> {
    load_for_edit(state, principal, id).await?;
    if !problems.is_empty() {
        return Err(AppError::Invalid(problems));
    }
    state.store.save_section(id, update).await?;
    Ok(Json(reread(state, id).await?))
}

#[utoipa::path(
    post,
    path = "/requests",
    operation_id = "create_request",
    request_body = CreateRequest,
    responses(
        (status = axum::http::StatusCode::CREATED, body = Request),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn create(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<CreateRequest>,
) -> Result<(StatusCode, Json<Request>), AppError> {
    let problems = body.check();
    if !problems.is_empty() {
        return Err(AppError::Invalid(problems));
    }
    let owner = contact(&state, &principal).await?;
    let case = state.store.create(owner, &body.dataset).await?;
    Ok((StatusCode::CREATED, Json(case.request.for_caller(true))))
}

#[utoipa::path(
    get,
    path = "/requests",
    operation_id = "list_my_requests",
    responses((status = axum::http::StatusCode::OK, body = Vec<RequestSummary>))
)]
pub async fn list_mine(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Vec<RequestSummary>>, AppError> {
    let contact = contact(&state, &principal).await?;
    let cases = state.store.list_owned(contact).await?;
    Ok(Json(
        cases.iter().map(|case| case.request.summary()).collect(),
    ))
}

#[utoipa::path(
    get,
    path = "/assigned-requests",
    operation_id = "list_assigned_requests",
    responses((status = axum::http::StatusCode::OK, body = Vec<RequestSummary>))
)]
pub async fn list_assigned(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Vec<RequestSummary>>, AppError> {
    let contact = contact(&state, &principal).await?;
    let cases = state.store.list_assigned(contact).await?;
    Ok(Json(
        cases.iter().map(|case| case.request.summary()).collect(),
    ))
}

#[utoipa::path(
    get,
    path = "/requests/{id}",
    operation_id = "get_request",
    params(("id" = Uuid, Path, description = "The request's id")),
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
    )
)]
pub async fn get_one(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<Json<Request>, AppError> {
    let (case, relation) = load(&state, &principal, id).await?;
    Ok(Json(case.request.for_caller(relation.may_edit())))
}

#[utoipa::path(
    put,
    path = "/requests/{id}/requestor",
    operation_id = "save_requestor_section",
    params(("id" = Uuid, Path, description = "The request's id")),
    request_body = RequestorSection,
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn save_requestor(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    Json(section): Json<RequestorSection>,
) -> Result<Json<Request>, AppError> {
    let problems = section.check_format();
    save_section(
        &state,
        &principal,
        id,
        SectionUpdate::Requestor(section),
        problems,
    )
    .await
}

#[utoipa::path(
    put,
    path = "/requests/{id}/project",
    operation_id = "save_project_section",
    params(("id" = Uuid, Path, description = "The request's id")),
    request_body = ProjectSection,
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn save_project(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    Json(section): Json<ProjectSection>,
) -> Result<Json<Request>, AppError> {
    let problems = section.check_format();
    save_section(
        &state,
        &principal,
        id,
        SectionUpdate::Project(section),
        problems,
    )
    .await
}

#[utoipa::path(
    put,
    path = "/requests/{id}/approvals",
    operation_id = "save_approvals_section",
    params(("id" = Uuid, Path, description = "The request's id")),
    request_body = ApprovalsSection,
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn save_approvals(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    Json(section): Json<ApprovalsSection>,
) -> Result<Json<Request>, AppError> {
    let problems = section.check_format();
    save_section(
        &state,
        &principal,
        id,
        SectionUpdate::Approvals(section),
        problems,
    )
    .await
}

#[utoipa::path(
    put,
    path = "/requests/{id}/spe",
    operation_id = "save_spe_section",
    params(("id" = Uuid, Path, description = "The request's id")),
    request_body = SpeSection,
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn save_spe(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    Json(section): Json<SpeSection>,
) -> Result<Json<Request>, AppError> {
    let problems = section.check_format();
    save_section(
        &state,
        &principal,
        id,
        SectionUpdate::Spe(section),
        problems,
    )
    .await
}

#[utoipa::path(
    put,
    path = "/requests/{id}/confirmation",
    operation_id = "save_confirmation_section",
    params(("id" = Uuid, Path, description = "The request's id")),
    request_body = ConfirmationSection,
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn save_confirmation(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    Json(section): Json<ConfirmationSection>,
) -> Result<Json<Request>, AppError> {
    let problems = section.check_format();
    save_section(
        &state,
        &principal,
        id,
        SectionUpdate::Confirmation(section),
        problems,
    )
    .await
}

/// Hands a request in. Everything required must be there, and afterwards it is read-only for the
/// requester: what Health-RI starts handling must not change underneath them.
#[utoipa::path(
    post,
    path = "/requests/{id}/submit",
    operation_id = "submit_request",
    params(("id" = Uuid, Path, description = "The request's id")),
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn submit(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<Json<Request>, AppError> {
    let case = load_for_edit(&state, &principal, id).await?;
    let problems = case.request.check_complete();
    if !problems.is_empty() {
        return Err(AppError::Invalid(problems));
    }
    state.store.submit(id).await?;
    Ok(Json(reread(&state, id).await?))
}
