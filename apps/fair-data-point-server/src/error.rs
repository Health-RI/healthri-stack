use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("resource not found")]
    NotFound,
    #[error("invalid request body: {0}")]
    InvalidInput(shacl_validation::ShaclError),
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    /// A previously-accepted (therefore already-validated) stored SHACL document failed to
    /// reparse; this is a server-side invariant violation, not a client input error.
    #[error("stored metadata schema is invalid: {0}")]
    CorruptStoredSchema(shacl_validation::ShaclError),
    #[error("triple store error: {0}")]
    TripleStore(triple_store::TripleStoreError),
    #[error("malformed SPARQL request body: {0}")]
    InvalidSparqlRequest(String),
    #[error("unsupported SPARQL request Content-Type: {0}")]
    UnsupportedSparqlContentType(String),
    #[error("forbidden: {0}")]
    Forbidden(#[from] auth_core::AuthzError),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::InvalidInput(_) | Self::InvalidSparqlRequest(_) => StatusCode::BAD_REQUEST,
            Self::Database(_) | Self::CorruptStoredSchema(_) => StatusCode::INTERNAL_SERVER_ERROR,
            Self::TripleStore(inner) => match inner {
                triple_store::TripleStoreError::InvalidQuery(_) => StatusCode::BAD_REQUEST,
                triple_store::TripleStoreError::Open(_)
                | triple_store::TripleStoreError::InvalidGraphIri(_)
                | triple_store::TripleStoreError::InvalidData(_)
                | triple_store::TripleStoreError::QueryFailed(_)
                | triple_store::TripleStoreError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
            },
            Self::UnsupportedSparqlContentType(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
        };
        tracing::warn!(error = %self, "request failed");
        (status, Json(json!({ "error": self.to_string() }))).into_response()
    }
}
