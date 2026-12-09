use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use utoipa::ToSchema;

/// Every non-2xx JSON response from this server uses this shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct ApiErrorBody {
    pub error: String,
}

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("resource not found")]
    NotFound,
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    /// A write that would break a uniqueness rule, e.g. registering the same source twice.
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("forbidden: {0}")]
    Forbidden(#[from] auth_core::AuthzError),
    /// A well-formed but semantically invalid request: a malformed source URL, a source that
    /// would be a self-registration, and similar validation failures.
    #[error("invalid request: {0}")]
    InvalidRequest(String),
    /// A search (or a request for a facet's values) that can't be run: too big, or naming a field
    /// no source declares, or filtering a field the wrong way, or a value that isn't valid for it.
    #[error("invalid search: {0}")]
    InvalidSearch(#[from] crate::compile::CompileError),
}

impl AppError {
    /// Turns a failed `metadata_point_sources` write into a conflict when it broke the one-row-per-node
    /// rule, and into a plain database error otherwise.
    #[must_use]
    pub fn from_source_write(error: sqlx::Error) -> Self {
        if error
            .as_database_error()
            .is_some_and(sqlx::error::DatabaseError::is_unique_violation)
        {
            Self::Conflict("a source with this base_url is already registered".to_owned())
        } else {
            Self::Database(error)
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::Database(_) => StatusCode::INTERNAL_SERVER_ERROR,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::InvalidRequest(_) | Self::InvalidSearch(_) => StatusCode::BAD_REQUEST,
        };
        if let Self::InvalidSearch(_) = &self {
            // A search's text and facets can hold anything a user typed, health terms included, so
            // the log says only that one was refused; the caller gets the reason in the response.
            tracing::warn!("search rejected as invalid");
        } else {
            tracing::warn!(error = %self, "request failed");
        }
        (
            status,
            Json(ApiErrorBody {
                error: self.to_string(),
            }),
        )
            .into_response()
    }
}
