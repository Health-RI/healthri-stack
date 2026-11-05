//! `GET /api/datasets/resolve`: what the catalog says about a dataset, so a client can show its
//! title (or refuse an unknown one) before a request is started.
//!
//! The handler's own errors are its `#[utoipa::path]` responses, so none repeats them in a
//! `# Errors` section.
#![allow(clippy::missing_errors_doc)]

use axum::Json;
use axum::extract::{Query, State};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};

use crate::AppState;
use crate::dataset::{DatasetIri, DatasetSummary};
use crate::error::{ApiErrorBody, AppError, ValidationErrorBody};
use crate::validation::FieldError;

#[derive(Debug, Deserialize, IntoParams, ToSchema)]
pub struct ResolveQuery {
    /// The dataset's IRI in the catalog.
    pub iri: String,
}

/// An identifier as a request body or query gave it, refused as a validation problem addressed
/// at `field` when it isn't one.
pub fn parse_iri(text: &str, field: &str) -> Result<DatasetIri, AppError> {
    DatasetIri::parse(text).map_err(|error| {
        AppError::Invalid(vec![FieldError {
            field: field.to_owned(),
            message: error.to_string(),
        }])
    })
}

/// Asks the catalog about `iri`.
pub async fn lookup(state: &AppState, iri: &DatasetIri) -> Result<DatasetSummary, AppError> {
    state
        .datasets
        .resolve(iri)
        .await?
        .ok_or(AppError::DatasetNotFound)
}

#[utoipa::path(
    get,
    path = "/datasets/resolve",
    operation_id = "resolve_dataset",
    params(ResolveQuery),
    responses(
        (status = axum::http::StatusCode::OK, body = DatasetSummary),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ValidationErrorBody),
        (status = axum::http::StatusCode::BAD_GATEWAY, body = ApiErrorBody),
    )
)]
pub async fn resolve(
    State(state): State<AppState>,
    Query(query): Query<ResolveQuery>,
) -> Result<Json<DatasetSummary>, AppError> {
    let iri = parse_iri(&query.iri, "iri")?;
    Ok(Json(lookup(&state, &iri).await?))
}
