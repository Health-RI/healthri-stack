use auth_core::Principal;
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use shacl_validation::ShaclValidator;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::{ApiErrorBody, AppError};
use crate::paging::PageQuery;
use crate::schema_composition;
use crate::schema_policy;

#[derive(sqlx::FromRow, Clone)]
pub struct DraftRow {
    pub schema_id: Uuid,
    pub label: String,
    pub shacl_document: String,
    pub abstract_schema: bool,
    pub extend_schema_ids: Vec<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

const DRAFT_COLUMNS: &str = "schema_id, label, shacl_document, abstract_schema, \
     extend_schema_ids, created_at, updated_at";

#[derive(Debug, Serialize, ToSchema)]
struct DraftSummary {
    schema_id: Uuid,
    label: String,
    abstract_schema: bool,
    extend_schema_ids: Vec<Uuid>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

impl From<&DraftRow> for DraftSummary {
    fn from(row: &DraftRow) -> Self {
        Self {
            schema_id: row.schema_id,
            label: row.label.clone(),
            abstract_schema: row.abstract_schema,
            extend_schema_ids: row.extend_schema_ids.clone(),
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

pub async fn fetch(state: &AppState, schema_id: Uuid) -> Result<Option<DraftRow>, AppError> {
    let query = format!("SELECT {DRAFT_COLUMNS} FROM metadata_schema_drafts WHERE schema_id = $1");
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(schema_id)
        .fetch_optional(&state.db)
        .await?)
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct DraftRequest {
    label: String,
    shacl_document: String,
    #[serde(default)]
    abstract_schema: bool,
    #[serde(default)]
    extend_schema_ids: Vec<Uuid>,
}

/// An open draft as listed for the people who may change schemas.
#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct DraftListItem {
    schema_id: Uuid,
    label: String,
    abstract_schema: bool,
    /// Whether the schema has a released version. A draft of one that has not is the schema's only
    /// trace: it is in no public list until it is released.
    released: bool,
    /// Who created the schema: absent for one that predates the record of it.
    created_by: Option<String>,
    updated_at: DateTime<Utc>,
}

/// One page of the open drafts, and how many there are in all.
#[derive(Debug, Serialize, ToSchema)]
pub struct DraftPage {
    items: Vec<DraftListItem>,
    /// How many drafts are open across every page.
    total: i64,
    page: u32,
    page_size: u32,
}

/// Lists every open draft, most recently changed first, one page at a time.
///
/// For schema curators and admins only: a draft is unreleased work, and the list is the way back
/// to one whose schema has no released version yet and so appears nowhere else.
#[utoipa::path(
    get,
    path = "/metadata-schemas/drafts",
    operation_id = "list_metadata_schema_drafts",
    params(PageQuery),
    responses((status = StatusCode::OK, body = DraftPage), (status = StatusCode::FORBIDDEN, description = "Only schema curators and admins see drafts", body = ApiErrorBody))
)]
pub async fn list(
    State(state): State<AppState>,
    Query(query): Query<PageQuery>,
    principal: Principal,
) -> Result<Json<DraftPage>, AppError> {
    schema_policy::require_curator(&principal)?;
    let page = query.request()?;
    let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM metadata_schema_drafts")
        .fetch_one(&state.db)
        .await?;
    let items: Vec<DraftListItem> = sqlx::query_as(
        "SELECT d.schema_id, d.label, d.abstract_schema, d.updated_at, ms.created_by, \
         EXISTS (SELECT 1 FROM metadata_schema_versions v WHERE v.schema_id = d.schema_id) \
             AS released \
         FROM metadata_schema_drafts d JOIN metadata_schemas ms ON ms.id = d.schema_id \
         ORDER BY d.updated_at DESC, d.schema_id LIMIT $1 OFFSET $2",
    )
    .bind(page.limit())
    .bind(page.offset())
    .fetch_all(&state.db)
    .await?;
    Ok(Json(DraftPage {
        items,
        total,
        page: page.page(),
        page_size: page.page_size(),
    }))
}

#[utoipa::path(
    get,
    path = "/metadata-schemas/{schema_id}/draft",
    operation_id = "get_metadata_schema_draft",
    responses((status = StatusCode::OK, body = DraftSummary, content_type = "application/json"))
)]
pub async fn get_one(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let draft = fetch(&state, schema_id).await?.ok_or(AppError::NotFound)?;

    rdf_negotiation::negotiate(
        &headers,
        &draft.shacl_document,
        || DraftSummary::from(&draft),
        AppError::CorruptStoredSchema,
    )
}

/// Opens a new draft for an existing family, to prepare its next version. `409` if one's already
/// open (a bare `schema_id` primary key on `metadata_schema_drafts` enforces at most one).
#[utoipa::path(
    post,
    path = "/metadata-schemas/{schema_id}/draft",
    operation_id = "create_metadata_schema_draft",
    request_body = DraftRequest,
    responses((status = StatusCode::CREATED), (status = StatusCode::FORBIDDEN, description = "Only schema curators and admins change schemas", body = ApiErrorBody))
)]
pub async fn create(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    principal: Principal,
    Json(request): Json<DraftRequest>,
) -> Result<impl IntoResponse, AppError> {
    schema_policy::require_curator(&principal)?;
    ShaclValidator::from_turtle(&request.shacl_document).map_err(AppError::InvalidInput)?;
    schema_composition::require_shapes(
        &request.shacl_document,
        request.abstract_schema,
        &request.extend_schema_ids,
    )?;

    let schema_exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM metadata_schemas WHERE id = $1)")
            .bind(schema_id)
            .fetch_one(&state.db)
            .await?;
    if !schema_exists {
        return Err(AppError::NotFound);
    }

    schema_composition::resolve_current_extends(
        &state,
        &request.extend_schema_ids,
        Some(schema_id),
    )
    .await?;

    let result = sqlx::query(
        "INSERT INTO metadata_schema_drafts \
         (schema_id, label, shacl_document, abstract_schema, extend_schema_ids) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(schema_id)
    .bind(&request.label)
    .bind(&request.shacl_document)
    .bind(request.abstract_schema)
    .bind(&request.extend_schema_ids)
    .execute(&state.db)
    .await;

    match result {
        Ok(_) => Ok(StatusCode::CREATED),
        Err(sqlx::Error::Database(database_error)) if database_error.is_unique_violation() => Err(
            AppError::Conflict(format!("a draft is already open for schema {schema_id}")),
        ),
        Err(error) => Err(AppError::from(error)),
    }
}

#[utoipa::path(
    put,
    path = "/metadata-schemas/{schema_id}/draft",
    operation_id = "update_metadata_schema_draft",
    request_body = DraftRequest,
    responses((status = StatusCode::NO_CONTENT), (status = StatusCode::FORBIDDEN, description = "Only schema curators and admins change schemas", body = ApiErrorBody))
)]
pub async fn update(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    principal: Principal,
    Json(request): Json<DraftRequest>,
) -> Result<impl IntoResponse, AppError> {
    schema_policy::require_curator(&principal)?;
    ShaclValidator::from_turtle(&request.shacl_document).map_err(AppError::InvalidInput)?;
    schema_composition::require_shapes(
        &request.shacl_document,
        request.abstract_schema,
        &request.extend_schema_ids,
    )?;
    fetch(&state, schema_id).await?.ok_or(AppError::NotFound)?;
    schema_composition::resolve_current_extends(
        &state,
        &request.extend_schema_ids,
        Some(schema_id),
    )
    .await?;

    sqlx::query(
        "UPDATE metadata_schema_drafts \
         SET label = $2, shacl_document = $3, abstract_schema = $4, extend_schema_ids = $5, \
             updated_at = now() \
         WHERE schema_id = $1",
    )
    .bind(schema_id)
    .bind(&request.label)
    .bind(&request.shacl_document)
    .bind(request.abstract_schema)
    .bind(&request.extend_schema_ids)
    .execute(&state.db)
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/metadata-schemas/{schema_id}/draft",
    operation_id = "delete_metadata_schema_draft",
    responses((status = StatusCode::NO_CONTENT), (status = StatusCode::FORBIDDEN, description = "Only schema curators and admins change schemas", body = ApiErrorBody))
)]
pub async fn delete(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    principal: Principal,
) -> Result<impl IntoResponse, AppError> {
    schema_policy::require_curator(&principal)?;
    let mut tx = state.db.begin().await?;
    let result = sqlx::query("DELETE FROM metadata_schema_drafts WHERE schema_id = $1")
        .bind(schema_id)
        .execute(&mut *tx)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    // A schema that was never released has nothing but this draft: discarding it discards the
    // schema, rather than leaving an empty one that no page lists and no one can reach.
    sqlx::query(
        "DELETE FROM metadata_schemas WHERE id = $1 \
         AND NOT EXISTS (SELECT 1 FROM metadata_schema_versions WHERE schema_id = $1)",
    )
    .bind(schema_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A resource's id, title and stored document, as read for the compatibility check.
/// A record checked by the preview: its id, title, document, and the version it is linked to.
type CheckedResource = (Uuid, Option<String>, String, String);

#[derive(Debug, Serialize, ToSchema)]
pub struct Regression {
    resource_id: Uuid,
    /// The record's own title, so a person can recognise it without opening it.
    resource_title: Option<String>,
    /// The version of this schema the record is linked to now, which releasing does not change.
    linked_version: String,
    violations: Vec<shacl_validation::Violation>,
}

/// How the records linked to one released version would fare against the draft.
#[derive(Debug, Serialize, ToSchema)]
pub struct VersionImpact {
    version: String,
    checked: usize,
    would_conform: usize,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CompatibilityReport {
    checked_against_version_id: Option<Uuid>,
    /// Every record linked to any released version of this schema.
    total_checked: usize,
    /// How many of those the draft would accept as they are.
    still_conforming: usize,
    regressions: Vec<Regression>,
    /// The same counts per released version the records are on, newest version first.
    per_version: Vec<VersionImpact>,
    /// What would change in the family's *own* shapes (not the merged composition validation
    /// above runs against) if this draft were released now, relative to the current latest
    /// version — `None` when there is no latest version yet to diff against (this family's first
    /// release). See [`shacl_validation::diff`] for what "structural" means and its blank-node
    /// caveat.
    diff: Option<shacl_validation::GraphDiff>,
}

/// Pure read-only impact preview: if the open draft were released right now, which of the
/// family's records would not conform to it? Computed fresh on every call, nothing cached or
/// persisted, no effect on release itself (releasing moves no record).
///
/// Every record linked to *any* released version of this family is checked, with the version it
/// is on: a record still on an older version is exactly the one a curator needs to know about,
/// and leaving it out made the preview say "0 of 0" while records existed. Not checked: records
/// under other families that extend this one (that needs a reverse-dependency index this server
/// does not have).
#[utoipa::path(
    get,
    path = "/metadata-schemas/{schema_id}/draft/compatibility",
    operation_id = "get_metadata_schema_draft_compatibility",
    responses((status = StatusCode::OK, body = CompatibilityReport))
)]
pub async fn compatibility(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
) -> Result<Json<CompatibilityReport>, AppError> {
    let draft = fetch(&state, schema_id).await?.ok_or(AppError::NotFound)?;

    let resolved_extends = schema_composition::resolve_current_extends(
        &state,
        &draft.extend_schema_ids,
        Some(schema_id),
    )
    .await?;
    let mut documents = vec![draft.shacl_document];
    documents.extend(schema_composition::fetch_documents(&state, &resolved_extends).await?);
    let refs: Vec<&str> = documents.iter().map(String::as_str).collect();
    let merged = shacl_validation::merge_turtle(&refs).map_err(AppError::CorruptStoredSchema)?;
    let validator = ShaclValidator::from_turtle(&merged).map_err(AppError::CorruptStoredSchema)?;

    let latest = schema_composition::fetch_latest_version(&state, schema_id).await?;
    let (checked_against_version_id, resources, diff): (
        Option<Uuid>,
        Vec<CheckedResource>,
        Option<shacl_validation::GraphDiff>,
    ) = match latest {
        Some(version) => {
            let rows = sqlx::query_as(
                "SELECT r.id, r.title, r.rdf_document, msv.version FROM resources r \
                     JOIN resource_metadata_schemas rms ON rms.resource_id = r.id \
                     JOIN metadata_schema_versions msv \
                       ON msv.id = rms.metadata_schema_version_id \
                     WHERE msv.schema_id = $1 \
                     ORDER BY msv.created_at DESC, r.title, r.id",
            )
            .bind(schema_id)
            .fetch_all(&state.db)
            .await?;
            let diff = shacl_validation::diff(&version.shacl_document, &documents[0])
                .map_err(AppError::CorruptStoredSchema)?;
            (Some(version.id), rows, Some(diff))
        }
        None => (None, Vec::new(), None),
    };

    let mut still_conforming = 0;
    let mut regressions = Vec::new();
    let mut per_version: Vec<VersionImpact> = Vec::new();
    for (resource_id, resource_title, rdf_document, linked_version) in &resources {
        let report = validator
            .validate_turtle(rdf_document)
            .map_err(AppError::CorruptStoredResource)?;
        // Rows arrive grouped by version (newest first), so a new group starts a new entry.
        if per_version
            .last()
            .is_none_or(|impact| &impact.version != linked_version)
        {
            per_version.push(VersionImpact {
                version: linked_version.clone(),
                checked: 0,
                would_conform: 0,
            });
        }
        if let Some(impact) = per_version.last_mut() {
            impact.checked += 1;
            if report.conforms {
                impact.would_conform += 1;
            }
        }
        if report.conforms {
            still_conforming += 1;
        } else {
            regressions.push(Regression {
                resource_id: *resource_id,
                resource_title: resource_title.clone(),
                linked_version: linked_version.clone(),
                violations: report.violations,
            });
        }
    }

    Ok(Json(CompatibilityReport {
        checked_against_version_id,
        total_checked: resources.len(),
        still_conforming,
        regressions,
        per_version,
        diff,
    }))
}
