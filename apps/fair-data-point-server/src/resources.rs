use axum::Json;
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::http::header::CONTENT_TYPE;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use serde::Serialize;
use shacl_validation::ShaclValidator;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::metadata_schemas;
use crate::rdf_index;
use crate::rdf_response::wants_turtle;

#[derive(sqlx::FromRow)]
struct ResourceRow {
    id: Uuid,
    rdf_document: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct ResourceSummary {
    id: Uuid,
    created_at: DateTime<Utc>,
}

impl From<&ResourceRow> for ResourceSummary {
    fn from(row: &ResourceRow) -> Self {
        Self {
            id: row.id,
            created_at: row.created_at,
        }
    }
}

pub async fn submit(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    rdf_document: String,
) -> Result<Response, AppError> {
    let shacl_document = metadata_schemas::fetch_shacl_document(&state, schema_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let validator =
        ShaclValidator::from_turtle(&shacl_document).map_err(AppError::CorruptStoredSchema)?;
    let report = validator
        .validate_turtle(&rdf_document)
        .map_err(AppError::InvalidInput)?;

    if !report.conforms {
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(report)).into_response());
    }

    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO resources (metadata_schema_id, rdf_document) VALUES ($1, $2) RETURNING id",
    )
    .bind(schema_id)
    .bind(&rdf_document)
    .fetch_one(&state.db)
    .await?;

    let graph_iri = rdf_index::resource_graph_iri(id);
    if let Err(error) = state.triple_store.load_turtle(&graph_iri, &rdf_document) {
        // Postgres is the source of truth; the store is a derived index. Roll the insert back
        // rather than leaving a row that a later restart's empty-store check won't repair.
        sqlx::query("DELETE FROM resources WHERE id = $1")
            .bind(id)
            .execute(&state.db)
            .await?;
        return Err(AppError::TripleStore(error));
    }

    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))).into_response())
}

pub async fn list_for_schema(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
) -> Result<Json<Vec<ResourceSummary>>, AppError> {
    metadata_schemas::fetch_shacl_document(&state, schema_id)
        .await?
        .ok_or(AppError::NotFound)?;

    let rows: Vec<ResourceRow> = sqlx::query_as(
        "SELECT id, rdf_document, created_at FROM resources WHERE metadata_schema_id = $1 ORDER BY created_at",
    )
    .bind(schema_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows.iter().map(ResourceSummary::from).collect()))
}

pub async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let row: ResourceRow =
        sqlx::query_as("SELECT id, rdf_document, created_at FROM resources WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound)?;

    if wants_turtle(&headers) {
        Ok(([(CONTENT_TYPE, "text/turtle")], row.rdf_document).into_response())
    } else {
        Ok(Json(ResourceSummary::from(&row)).into_response())
    }
}
