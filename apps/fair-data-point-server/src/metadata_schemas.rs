use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use shacl_validation::ShaclValidator;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::dto::CreatedId;
use crate::error::AppError;
use crate::schema_composition;

#[derive(sqlx::FromRow)]
struct MetadataSchemaRow {
    id: Uuid,
    label: String,
    version: String,
    shacl_document: String,
    target_classes: Vec<String>,
    abstract_schema: bool,
    extend_schema_ids: Vec<Uuid>,
    created_at: DateTime<Utc>,
    resource_count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MetadataSchemaSummary {
    id: Uuid,
    label: String,
    version: String,
    target_classes: Vec<String>,
    abstract_schema: bool,
    /// The schemas this one extends, so a new draft can start from the same composition.
    extend_schema_ids: Vec<Uuid>,
    created_at: DateTime<Utc>,
    /// How many resources have ever been submitted against this schema family (any of its
    /// released versions) — not just its current-latest one.
    resource_count: i64,
}

impl From<&MetadataSchemaRow> for MetadataSchemaSummary {
    fn from(row: &MetadataSchemaRow) -> Self {
        Self {
            id: row.id,
            label: row.label.clone(),
            version: row.version.clone(),
            target_classes: row.target_classes.clone(),
            abstract_schema: row.abstract_schema,
            extend_schema_ids: row.extend_schema_ids.clone(),
            created_at: row.created_at,
            resource_count: row.resource_count,
        }
    }
}

// Ends right before any `WHERE` a caller adds - `GROUP_BY` below (needed once `resource_count`
// is an aggregate) comes after that, so this can't include it up front the way a plain filter
// clause could.
const LATEST_VERSION_JOIN: &str = "SELECT ms.id, msv.label, msv.version, msv.shacl_document, \
     msv.target_classes, msv.abstract_schema, msv.extend_schema_ids, ms.created_at, \
     COUNT(DISTINCT rms.resource_id) AS resource_count \
     FROM metadata_schemas ms \
     JOIN metadata_schema_versions msv ON msv.schema_id = ms.id AND msv.latest \
     LEFT JOIN metadata_schema_versions all_msv ON all_msv.schema_id = ms.id \
     LEFT JOIN resource_metadata_schemas rms ON rms.metadata_schema_version_id = all_msv.id";

// `COUNT(DISTINCT rms.resource_id)`, not `COUNT(*)`, in the SELECT above is what makes a schema
// with zero resources correctly count as 0 rather than 1 (from the outer-joined null row), and
// avoids double-counting a resource linked to more than one of the family's released versions -
// this GROUP BY just needs every other selected column so that COUNT is the only aggregate.
const GROUP_BY: &str = " GROUP BY ms.id, msv.label, msv.version, msv.shacl_document, \
     msv.target_classes, msv.abstract_schema, msv.extend_schema_ids, ms.created_at";

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateMetadataSchemaRequest {
    label: String,
    shacl_document: String,
    #[serde(default)]
    abstract_schema: bool,
    #[serde(default)]
    extend_schema_ids: Vec<Uuid>,
}

/// Creates a new schema family with its initial open draft. Unlike every other endpoint in this
/// server, this takes a JSON body rather than a raw-Turtle body plus query params — there are now
/// more structured fields than a single label, and the reference implementation's own equivalent
/// endpoint is JSON-in too.
#[utoipa::path(
    post,
    path = "/metadata-schemas",
    operation_id = "create_metadata_schema",
    request_body = CreateMetadataSchemaRequest,
    responses((status = StatusCode::CREATED, body = CreatedId))
)]
pub async fn create(
    State(state): State<AppState>,
    Json(request): Json<CreateMetadataSchemaRequest>,
) -> Result<impl IntoResponse, AppError> {
    ShaclValidator::from_turtle(&request.shacl_document).map_err(AppError::InvalidInput)?;
    schema_composition::require_shapes(
        &request.shacl_document,
        request.abstract_schema,
        &request.extend_schema_ids,
    )?;

    let schema_id = Uuid::new_v4();
    schema_composition::resolve_current_extends(
        &state,
        &request.extend_schema_ids,
        Some(schema_id),
    )
    .await?;

    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT INTO metadata_schemas (id) VALUES ($1)")
        .bind(schema_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO metadata_schema_drafts \
         (schema_id, label, shacl_document, abstract_schema, extend_schema_ids) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(schema_id)
    .bind(&request.label)
    .bind(&request.shacl_document)
    .bind(request.abstract_schema)
    .bind(&request.extend_schema_ids)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(CreatedId { id: schema_id })))
}

#[utoipa::path(
    get,
    path = "/metadata-schemas",
    operation_id = "list_metadata_schemas",
    responses((status = StatusCode::OK, body = Vec<MetadataSchemaSummary>))
)]
pub async fn list(
    State(state): State<AppState>,
) -> Result<Json<Vec<MetadataSchemaSummary>>, AppError> {
    let query = format!("{LATEST_VERSION_JOIN}{GROUP_BY} ORDER BY ms.created_at");
    let rows: Vec<MetadataSchemaRow> = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .fetch_all(&state.db)
        .await?;
    Ok(Json(rows.iter().map(MetadataSchemaSummary::from).collect()))
}

#[utoipa::path(
    get,
    path = "/metadata-schemas/{id}",
    operation_id = "get_metadata_schema",
    responses((status = StatusCode::OK, body = MetadataSchemaSummary, content_type = "application/json"))
)]
pub async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: axum::http::HeaderMap,
) -> Result<Response, AppError> {
    let query = format!("{LATEST_VERSION_JOIN} WHERE ms.id = $1{GROUP_BY}");
    let row: MetadataSchemaRow = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)?;

    rdf_negotiation::negotiate(
        &headers,
        &row.shacl_document,
        || MetadataSchemaSummary::from(&row),
        AppError::CorruptStoredSchema,
    )
}

/// The shapes a *new* submission to `schema_id` is actually validated against right now: the
/// family's current latest version merged with whatever it extends (see
/// [`schema_composition::resolve_validation_shacl`]). Deliberately a separate endpoint from
/// `get_one`'s Turtle representation, which returns only this schema's *own* declared shape (so
/// an extending schema's detail page shows just its own contribution, not what it inherits) —
/// this one is what `fair-data-point-client`'s generated resource form fetches, so fields for
/// inherited properties (e.g. a base shape's required `dct:title`) actually appear instead of
/// only surfacing as an opaque validation failure on submit. No fixed JSON body (there's no
/// single schema for "arbitrary merged shapes"), so registered as a plain route rather than
/// through `routes!()`/`utoipa::path`, matching `preview`'s existing precedent below.
pub async fn get_effective_shacl(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: axum::http::HeaderMap,
) -> Result<Response, AppError> {
    let (_version_id, merged) = schema_composition::resolve_validation_shacl(&state, id).await?;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, AppError::CorruptStoredSchema)
}

#[derive(Debug, Deserialize)]
pub struct PreviewRequest {
    schema_ids: Vec<Uuid>,
}

/// Merges the current-latest versions of an arbitrary set of published schemas (and whatever
/// they transitively extend), without needing an existing draft. Mirrors the reference
/// implementation's `/preview`.
pub async fn preview(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
    Json(request): Json<PreviewRequest>,
) -> Result<Response, AppError> {
    let resolved =
        schema_composition::resolve_current_extends(&state, &request.schema_ids, None).await?;
    let merged = schema_composition::merge_versions(&state, &resolved).await?;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, AppError::CorruptStoredSchema)
}
