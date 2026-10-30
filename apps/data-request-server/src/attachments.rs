//! The attachment endpoints: upload, download and remove a document on a request.
//!
//! An upload is checked before a byte is read (who may change the request, the file's type, name
//! and declared size) and again while it streams (its actual size), and is passed on to
//! Dataverse as it arrives: nothing is buffered whole and nothing touches this server's disk. File
//! names are sanitised and never logged.
//!
//! Each handler's possible errors are its `#[utoipa::path]` responses, so none repeats them in a
//! `# Errors` section.
#![allow(clippy::missing_errors_doc)]

use auth_core::Principal;
use axum::Json;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use uuid::Uuid;

use crate::AppState;
use crate::attachment::{
    AttachmentKind, MAX_ATTACHMENT_BYTES, is_allowed_media_type, limited, sanitize_file_name,
};
use crate::error::{ApiErrorBody, AppError, ValidationErrorBody};
use crate::request::Request;
use crate::requests::{load, load_for_edit, reread};
use crate::validation::{FieldError, MSG_REQUIRED};

/// The header a client sends the file's name in.
pub const FILE_NAME_HEADER: &str = "x-file-name";
const NOSNIFF: &str = "nosniff";
const NO_STORE: &str = "no-store";
const OCTET_STREAM: &str = "application/octet-stream";

fn header_text<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

fn declared_length(headers: &HeaderMap) -> Result<usize, AppError> {
    header_text(headers, header::CONTENT_LENGTH.as_str())
        .and_then(|value| value.parse::<usize>().ok())
        .ok_or(AppError::LengthRequired)
}

#[utoipa::path(
    put,
    path = "/requests/{id}/attachments/{kind}",
    operation_id = "upload_attachment",
    params(
        ("id" = Uuid, Path, description = "The request's id"),
        ("kind" = AttachmentKind, Path, description = "Which document this is"),
        ("x-file-name" = String, Header, description = "The file's name"),
    ),
    request_body(content = Vec<u8>, content_type = "application/octet-stream"),
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
        (status = axum::http::StatusCode::LENGTH_REQUIRED, body = ApiErrorBody),
        (status = axum::http::StatusCode::PAYLOAD_TOO_LARGE, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNSUPPORTED_MEDIA_TYPE, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
    )
)]
pub async fn upload(
    State(state): State<AppState>,
    principal: Principal,
    Path((id, kind)): Path<(Uuid, AttachmentKind)>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<Request>, AppError> {
    load_for_edit(&state, &principal, id).await?;

    let content_type = header_text(&headers, header::CONTENT_TYPE.as_str()).unwrap_or_default();
    if !is_allowed_media_type(content_type) {
        return Err(AppError::UnsupportedMediaType);
    }
    let file_name = header_text(&headers, FILE_NAME_HEADER)
        .and_then(sanitize_file_name)
        .ok_or_else(|| {
            AppError::Invalid(vec![FieldError {
                field: "file_name".to_owned(),
                message: MSG_REQUIRED.to_owned(),
            }])
        })?;
    if declared_length(&headers)? > MAX_ATTACHMENT_BYTES {
        return Err(AppError::TooLarge);
    }

    let content = Box::pin(limited(body.into_data_stream(), MAX_ATTACHMENT_BYTES));
    state.store.attach(id, kind, &file_name, content).await?;
    Ok(Json(reread(&state, id).await?))
}

#[utoipa::path(
    get,
    path = "/requests/{id}/attachments/{kind}",
    operation_id = "download_attachment",
    params(
        ("id" = Uuid, Path, description = "The request's id"),
        ("kind" = AttachmentKind, Path, description = "Which document"),
    ),
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<u8>, content_type = "application/octet-stream"),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
    )
)]
pub async fn download(
    State(state): State<AppState>,
    principal: Principal,
    Path((id, kind)): Path<(Uuid, AttachmentKind)>,
) -> Result<Response, AppError> {
    // Its requester and the provider it is assigned to may read it; anyone else gets a 404.
    load(&state, &principal, id).await?;
    let file = state
        .store
        .download(id, kind)
        .await?
        .ok_or(AppError::NotFound)?;

    // Always an attachment, never shown inline: a file someone uploaded must not be rendered by
    // the browser as part of this site.
    let disposition = file
        .file_name
        .as_deref()
        .and_then(sanitize_file_name)
        .map_or_else(
            || "attachment".to_owned(),
            |name| format!("attachment; filename=\"{name}\""),
        );
    let mut response = Body::from_stream(file.content).into_response();
    *response.status_mut() = StatusCode::OK;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(OCTET_STREAM));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(NO_STORE));
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static(NOSNIFF),
    );
    if let Ok(value) = HeaderValue::from_str(&disposition) {
        headers.insert(header::CONTENT_DISPOSITION, value);
    }
    Ok(response)
}

#[utoipa::path(
    delete,
    path = "/requests/{id}/attachments/{kind}",
    operation_id = "remove_attachment",
    params(
        ("id" = Uuid, Path, description = "The request's id"),
        ("kind" = AttachmentKind, Path, description = "Which document"),
    ),
    responses(
        (status = axum::http::StatusCode::OK, body = Request),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::CONFLICT, body = ApiErrorBody),
    )
)]
pub async fn remove(
    State(state): State<AppState>,
    principal: Principal,
    Path((id, kind)): Path<(Uuid, AttachmentKind)>,
) -> Result<Json<Request>, AppError> {
    load_for_edit(&state, &principal, id).await?;
    state.store.detach(id, kind).await?;
    Ok(Json(reread(&state, id).await?))
}
