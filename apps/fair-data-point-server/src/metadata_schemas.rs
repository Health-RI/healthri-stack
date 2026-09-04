use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::http::header::CONTENT_TYPE;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use shacl_validation::ShaclValidator;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::rdf_index;
use crate::rdf_response::wants_turtle;

#[derive(sqlx::FromRow)]
struct MetadataSchemaRow {
    id: Uuid,
    label: String,
    shacl_document: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct MetadataSchemaSummary {
    id: Uuid,
    label: String,
    created_at: DateTime<Utc>,
}

impl From<&MetadataSchemaRow> for MetadataSchemaSummary {
    fn from(row: &MetadataSchemaRow) -> Self {
        Self {
            id: row.id,
            label: row.label.clone(),
            created_at: row.created_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct CreateMetadataSchemaParams {
    label: String,
}

pub async fn create(
    State(state): State<AppState>,
    Query(params): Query<CreateMetadataSchemaParams>,
    shacl_document: String,
) -> Result<impl IntoResponse, AppError> {
    ShaclValidator::from_turtle(&shacl_document).map_err(AppError::InvalidInput)?;

    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO metadata_schemas (label, shacl_document) VALUES ($1, $2) RETURNING id",
    )
    .bind(&params.label)
    .bind(&shacl_document)
    .fetch_one(&state.db)
    .await?;

    let graph_iri = rdf_index::metadata_schema_graph_iri(id);
    if let Err(error) = state.triple_store.load_turtle(&graph_iri, &shacl_document) {
        // Postgres is the source of truth; the store is a derived index. Roll the insert back
        // rather than leaving a row that a later restart's empty-store check won't repair.
        sqlx::query("DELETE FROM metadata_schemas WHERE id = $1")
            .bind(id)
            .execute(&state.db)
            .await?;
        return Err(AppError::TripleStore(error));
    }

    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))))
}

pub async fn list(
    State(state): State<AppState>,
) -> Result<Json<Vec<MetadataSchemaSummary>>, AppError> {
    let rows: Vec<MetadataSchemaRow> = sqlx::query_as(
        "SELECT id, label, shacl_document, created_at FROM metadata_schemas ORDER BY created_at",
    )
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows.iter().map(MetadataSchemaSummary::from).collect()))
}

pub async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let row: MetadataSchemaRow = sqlx::query_as(
        "SELECT id, label, shacl_document, created_at FROM metadata_schemas WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;

    if wants_turtle(&headers) {
        Ok(([(CONTENT_TYPE, "text/turtle")], row.shacl_document).into_response())
    } else {
        Ok(Json(MetadataSchemaSummary::from(&row)).into_response())
    }
}

pub async fn fetch_shacl_document(state: &AppState, id: Uuid) -> Result<Option<String>, AppError> {
    let document: Option<String> =
        sqlx::query_scalar("SELECT shacl_document FROM metadata_schemas WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.db)
            .await?;
    Ok(document)
}
