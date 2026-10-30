use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use utoipa::ToSchema;

use crate::store::StoreError;
use crate::validation::FieldError;

/// Every non-2xx JSON response from this server uses this shape, except a validation failure,
/// which adds its list of problems ([`ValidationErrorBody`]).
#[derive(Debug, Serialize, ToSchema)]
pub struct ApiErrorBody {
    pub error: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ValidationErrorBody {
    pub error: String,
    pub problems: Vec<FieldError>,
}

const MSG_NOT_FOUND: &str = "request not found";
const MSG_FORBIDDEN: &str = "this request is read-only for you";
const MSG_LOCKED: &str = "this request has been submitted and can no longer be changed";
const MSG_INVALID: &str = "the request has problems";
const MSG_LENGTH_REQUIRED: &str = "send the file's size in a Content-Length header";
const MSG_TOO_LARGE: &str = "the file is too large";
const MSG_MEDIA_TYPE: &str = "that kind of file is not accepted";
const MSG_DATASET_NOT_FOUND: &str = "dataset not found in the catalog";
const MSG_CATALOG: &str = "the dataset catalog is unavailable";
const MSG_STORE: &str = "the request store is unavailable";

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// Also what a request someone else owns looks like: its existence isn't theirs to learn.
    #[error("request not found")]
    NotFound,
    /// A provider trying to change a request.
    #[error("forbidden")]
    Forbidden,
    /// Changing a request that has already been submitted.
    #[error("request already submitted")]
    Submitted,
    #[error("request has problems")]
    Invalid(Vec<FieldError>),
    /// An upload with no `Content-Length`, so its size can't be checked before it is read.
    #[error("length required")]
    LengthRequired,
    /// An upload larger than allowed.
    #[error("file too large")]
    TooLarge,
    /// An upload of a kind of file that is not accepted.
    #[error("unsupported media type")]
    UnsupportedMediaType,
    /// A dataset identifier that no catalog that answered knows.
    #[error("dataset not found")]
    DatasetNotFound,
    /// No catalog answered, so a dataset can be neither confirmed nor refused.
    #[error("catalog unavailable")]
    CatalogUnavailable(#[from] crate::catalog::CatalogError),
    #[error(transparent)]
    Store(#[from] StoreError),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match &self {
            Self::NotFound => (StatusCode::NOT_FOUND, MSG_NOT_FOUND),
            Self::Forbidden => (StatusCode::FORBIDDEN, MSG_FORBIDDEN),
            Self::Submitted => (StatusCode::CONFLICT, MSG_LOCKED),
            Self::Invalid(_) => (StatusCode::UNPROCESSABLE_ENTITY, MSG_INVALID),
            Self::LengthRequired => (StatusCode::LENGTH_REQUIRED, MSG_LENGTH_REQUIRED),
            Self::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, MSG_TOO_LARGE),
            Self::UnsupportedMediaType => (StatusCode::UNSUPPORTED_MEDIA_TYPE, MSG_MEDIA_TYPE),
            Self::DatasetNotFound => (StatusCode::NOT_FOUND, MSG_DATASET_NOT_FOUND),
            Self::CatalogUnavailable(_) => (StatusCode::BAD_GATEWAY, MSG_CATALOG),
            // Whatever Dataverse said stays in the log (and only its code, see `dataverse`),
            // never in the response.
            Self::Store(_) => (StatusCode::BAD_GATEWAY, MSG_STORE),
        };
        // A rejected form field is the requester's mistake, not an event worth a warning, and
        // logging it would mean logging their input's shape.
        if !matches!(self, Self::Invalid(_)) {
            tracing::warn!(error = %self, "request failed");
        }
        match self {
            Self::Invalid(problems) => (
                status,
                Json(ValidationErrorBody {
                    error: message.to_owned(),
                    problems,
                }),
            )
                .into_response(),
            _ => (
                status,
                Json(ApiErrorBody {
                    error: message.to_owned(),
                }),
            )
                .into_response(),
        }
    }
}
