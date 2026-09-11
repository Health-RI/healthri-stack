use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use utoipa::ToSchema;

use crate::federation::FederationError;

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
    #[error("forbidden: {0}")]
    Forbidden(#[from] auth_core::AuthzError),
    /// A well-formed but semantically invalid request: a malformed source URL, a source that
    /// would be a self-registration, and similar validation failures.
    #[error("invalid request: {0}")]
    InvalidRequest(String),
    #[error("malformed SPARQL request body: {0}")]
    InvalidSparqlRequest(String),
    #[error("unsupported SPARQL request Content-Type: {0}")]
    UnsupportedSparqlContentType(String),
    #[error("federation error: {0}")]
    Federation(#[from] FederationError),
    #[error("failed to build federated query: {0}")]
    InvalidQuery(#[from] dcat::query::QueryError),
    /// Merging or reserializing federated results failed — always a server-side issue (a source
    /// answering in an unexpected shape, or a bug in the merge itself), never a client input
    /// error.
    #[error("failed to merge federated results: {0}")]
    MergeFailed(String),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Database(_) | Self::MergeFailed(_) => StatusCode::INTERNAL_SERVER_ERROR,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::InvalidRequest(_) | Self::InvalidSparqlRequest(_) | Self::InvalidQuery(_) => {
                StatusCode::BAD_REQUEST
            }
            Self::UnsupportedSparqlContentType(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::Federation(inner) => match inner {
                FederationError::InvalidQuery(_) => StatusCode::BAD_REQUEST,
                FederationError::MergeFailed(_) | FederationError::ClientBuildFailed(_) => {
                    StatusCode::INTERNAL_SERVER_ERROR
                }
            },
        };
        tracing::warn!(error = %self, "request failed");
        (
            status,
            Json(ApiErrorBody {
                error: self.to_string(),
            }),
        )
            .into_response()
    }
}
