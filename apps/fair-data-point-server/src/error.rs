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
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::InvalidInput(_) => StatusCode::BAD_REQUEST,
            Self::Database(_) | Self::CorruptStoredSchema(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        tracing::warn!(error = %self, "request failed");
        (status, Json(json!({ "error": self.to_string() }))).into_response()
    }
}
