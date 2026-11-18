use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use utoipa::ToSchema;

/// Every non-2xx JSON response from this server uses this shape, *except* a resource
/// submission's `422`, which carries a structured [`shacl_validation::ValidationReport`] instead.
#[derive(Debug, Serialize, ToSchema)]
pub struct ApiErrorBody {
    pub error: String,
}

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
    /// A well-formed but semantically invalid request: not a valid/successor semver, or a cyclic
    /// `extend_schema_ids` configuration. Distinct from [`Self::InvalidInput`], which is
    /// specifically about SHACL/RDF parse failures.
    #[error("invalid request: {0}")]
    InvalidRequest(String),
    /// A request that is understood but clashes with what is already stored. Its message is the
    /// whole answer, with no category in front (the `409` already says "conflict"): the client
    /// shows it as it is, since it names what to do instead.
    #[error("{0}")]
    Conflict(String),
    /// A previously-accepted (therefore already-validated) stored resource document failed to
    /// reparse when re-checked against a candidate schema — a server-side invariant violation,
    /// not a client input error, and not specifically about schema data (see
    /// [`Self::CorruptStoredSchema`] for that).
    #[error("stored resource is invalid: {0}")]
    CorruptStoredResource(shacl_validation::ShaclError),
    /// An internally-built `?q=` search query against the triple store returned a
    /// `sparql-results+json` body this server's own parser couldn't make sense of — a
    /// server-side invariant violation (the query and the requested format are both ours), not a
    /// client input error.
    #[error("resource search index returned malformed results: {0}")]
    CorruptSearchIndex(String),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::InvalidInput(_) | Self::InvalidSparqlRequest(_) | Self::InvalidRequest(_) => {
                StatusCode::BAD_REQUEST
            }
            Self::Database(_)
            | Self::CorruptStoredSchema(_)
            | Self::CorruptStoredResource(_)
            | Self::CorruptSearchIndex(_) => StatusCode::INTERNAL_SERVER_ERROR,
            Self::TripleStore(inner) => match inner {
                triple_store::TripleStoreError::InvalidQuery(_)
                | triple_store::TripleStoreError::TooManyResults(_) => StatusCode::BAD_REQUEST,
                triple_store::TripleStoreError::NotAcceptable => StatusCode::NOT_ACCEPTABLE,
                triple_store::TripleStoreError::TimedOut(_) => StatusCode::SERVICE_UNAVAILABLE,
                triple_store::TripleStoreError::Open(_)
                | triple_store::TripleStoreError::InvalidGraphIri(_)
                | triple_store::TripleStoreError::InvalidData(_)
                | triple_store::TripleStoreError::QueryFailed(_)
                | triple_store::TripleStoreError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
            },
            Self::UnsupportedSparqlContentType(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::Conflict(_) => StatusCode::CONFLICT,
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
