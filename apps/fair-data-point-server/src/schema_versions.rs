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
use crate::audit::{self, AuditAction, Change, RecordKind};
use crate::dto::ReleasedVersion;
use crate::error::{ApiErrorBody, AppError};
use crate::paging::PageQuery;
use crate::rdf_index;
use crate::schema_composition::{self, SchemaVersionRow};
use crate::schema_drafts;
use crate::schema_policy;
use crate::visibility;

#[derive(Debug, Serialize, ToSchema)]
pub struct VersionSummary {
    id: Uuid,
    schema_id: Uuid,
    version: String,
    label: String,
    target_classes: Vec<String>,
    content_hash: String,
    abstract_schema: bool,
    latest: bool,
    /// Who released this version: absent for one that predates the record of it, and for a caller
    /// who is not signed in (a username is personal data).
    released_by: Option<String>,
    created_at: DateTime<Utc>,
}

impl VersionSummary {
    /// The summary of `row` as `viewer` may see it: who released it only for someone signed in
    /// (see [`visibility`]).
    fn of(row: &SchemaVersionRow, viewer: Option<&Principal>) -> Self {
        Self {
            id: row.id,
            schema_id: row.schema_id,
            version: row.version.clone(),
            label: row.label.clone(),
            target_classes: row.target_classes.clone(),
            content_hash: row.content_hash.clone(),
            abstract_schema: row.abstract_schema,
            latest: row.latest,
            released_by: visibility::person_for(viewer, row.released_by.as_ref()),
            created_at: row.created_at,
        }
    }
}

const VERSION_ROW_COLUMNS: &str = "id, schema_id, version, label, shacl_document, \
     target_classes, content_hash, abstract_schema, extend_schema_ids, \
     resolved_extend_version_ids, latest, released_by, created_at";

/// One page of a schema's versions, and how many it has in all.
#[derive(Debug, Serialize, ToSchema)]
pub struct VersionPage {
    items: Vec<VersionSummary>,
    /// How many versions the schema has across every page.
    total: i64,
    page: u32,
    page_size: u32,
}

/// Lists the released versions of a schema, newest first, one page at a time.
#[utoipa::path(
    get,
    path = "/metadata-schemas/{schema_id}/versions",
    operation_id = "list_metadata_schema_versions",
    params(PageQuery),
    responses((status = StatusCode::OK, body = VersionPage)),
    security((), ("bearerAuth" = []))
)]
pub async fn list(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    Query(query): Query<PageQuery>,
    viewer: Option<Principal>,
) -> Result<Json<VersionPage>, AppError> {
    let page = query.request()?;
    let total: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM metadata_schema_versions WHERE schema_id = $1")
            .bind(schema_id)
            .fetch_one(&state.db)
            .await?;
    let sql = format!(
        "SELECT {VERSION_ROW_COLUMNS} FROM metadata_schema_versions \
         WHERE schema_id = $1 ORDER BY created_at DESC, id LIMIT $2 OFFSET $3"
    );
    let rows: Vec<SchemaVersionRow> = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(schema_id)
        .bind(page.limit())
        .bind(page.offset())
        .fetch_all(&state.db)
        .await?;
    Ok(Json(VersionPage {
        items: rows
            .iter()
            .map(|row| VersionSummary::of(row, viewer.as_ref()))
            .collect(),
        total,
        page: page.page(),
        page_size: page.page_size(),
    }))
}

#[utoipa::path(
    get,
    path = "/metadata-schemas/{schema_id}/versions/{version}",
    operation_id = "get_metadata_schema_version",
    responses((status = StatusCode::OK, body = VersionSummary, content_type = "application/json")),
    security((), ("bearerAuth" = []))
)]
pub async fn get_one(
    State(state): State<AppState>,
    Path((schema_id, version)): Path<(Uuid, String)>,
    headers: HeaderMap,
    viewer: Option<Principal>,
) -> Result<Response, AppError> {
    let query = format!(
        "SELECT {VERSION_ROW_COLUMNS} FROM metadata_schema_versions \
         WHERE schema_id = $1 AND version = $2"
    );
    let row: SchemaVersionRow = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(schema_id)
        .bind(&version)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)?;

    rdf_negotiation::negotiate(
        &headers,
        &row.shacl_document,
        || VersionSummary::of(&row, viewer.as_ref()),
        AppError::CorruptStoredSchema,
    )
}

/// The shapes a resource linked to this released version is checked against: the version's own
/// shapes merged with what it extended when it was released. The version-pinned counterpart of
/// `metadata_schemas::get_effective_shacl` (which is always the latest): the edit form of a
/// resource still on an older version builds its fields from this, so it asks for what that
/// version requires, not for what a newer one added. A plain route for the same reason as
/// `get_effective_shacl`: there is no fixed JSON body for arbitrary merged shapes.
pub async fn get_effective_shacl(
    State(state): State<AppState>,
    Path((schema_id, version)): Path<(Uuid, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let version_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM metadata_schema_versions WHERE schema_id = $1 AND version = $2",
    )
    .bind(schema_id)
    .bind(&version)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    let merged =
        schema_composition::resolve_version_validation_shacl(&state, schema_id, version_id).await?;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, AppError::CorruptStoredSchema)
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct DiffQuery {
    from: Uuid,
    to: Uuid,
}

/// A structural diff between any two released schema versions' SHACL documents, identified by
/// their own row ids rather than nested under a `schema_id` — `from` and `to` need not belong to
/// the same schema family. See [`shacl_validation::diff`] for what "structural" means here and
/// its blank-node caveat.
#[utoipa::path(
    get,
    path = "/schema-version-diff",
    operation_id = "diff_metadata_schema_versions",
    params(DiffQuery),
    responses((status = StatusCode::OK, body = shacl_validation::GraphDiff)),
    security((), ("bearerAuth" = []))
)]
pub async fn diff(
    State(state): State<AppState>,
    Query(query): Query<DiffQuery>,
) -> Result<Json<shacl_validation::GraphDiff>, AppError> {
    let documents = schema_composition::fetch_documents(&state, &[query.from, query.to]).await?;
    let result = shacl_validation::diff(&documents[0], &documents[1])
        .map_err(AppError::CorruptStoredSchema)?;
    Ok(Json(result))
}

/// What the audit log says a release of `schema_id` did, named by the released label when known.
const fn released(schema_id: Uuid, label: Option<String>) -> Change {
    Change::new(
        AuditAction::SchemaVersionReleased,
        RecordKind::Schema,
        schema_id,
        label,
    )
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReleaseRequest {
    version: String,
}

/// Releases the family's open draft as a new immutable version.
#[utoipa::path(
    post,
    path = "/metadata-schemas/{schema_id}/versions",
    operation_id = "release_metadata_schema_version",
    request_body = ReleaseRequest,
    responses((status = StatusCode::CREATED, body = ReleasedVersion), (status = StatusCode::FORBIDDEN, description = "Only schema curators and admins change schemas", body = ApiErrorBody))
)]
pub async fn release(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    principal: Principal,
    Json(request): Json<ReleaseRequest>,
) -> Result<impl IntoResponse, AppError> {
    let allowed = schema_policy::require_curator(&principal);
    audit::refuse_unless(&state.db, &principal, allowed, released(schema_id, None)).await?;
    let new_version = semver::Version::parse(&request.version)
        .map_err(|error| AppError::InvalidRequest(format!("invalid version: {error}")))?;

    let mut tx = state.db.begin().await?;

    // Locks against a second concurrent release for the same family: both would otherwise race
    // to read the same "current latest," both pass their own greater-than check, and both
    // proceed. Since the draft row is deleted on success, a loser here finds no draft at all once
    // it acquires the lock and correctly 404s rather than double-releasing.
    let draft: Option<schema_drafts::DraftRow> = sqlx::query_as(
        "SELECT schema_id, label, shacl_document, abstract_schema, extend_schema_ids, \
         created_at, updated_at \
         FROM metadata_schema_drafts WHERE schema_id = $1 FOR UPDATE",
    )
    .bind(schema_id)
    .fetch_optional(&mut *tx)
    .await?;
    let draft = draft.ok_or(AppError::NotFound)?;

    ShaclValidator::from_turtle(&draft.shacl_document).map_err(AppError::InvalidInput)?;

    let current_latest = schema_composition::fetch_latest_version(&state, schema_id).await?;
    if let Some(current) = &current_latest {
        let current_version = semver::Version::parse(&current.version).map_err(|error| {
            AppError::InvalidRequest(format!("stored version invalid: {error}"))
        })?;
        if new_version <= current_version {
            return Err(AppError::InvalidRequest(format!(
                "version {new_version} must be greater than the current latest {current_version}"
            )));
        }
    }

    let resolved_extend_version_ids = schema_composition::resolve_current_extends(
        &state,
        &draft.extend_schema_ids,
        Some(schema_id),
    )
    .await?;
    let target_classes =
        shacl_validation::target_classes(&draft.shacl_document).map_err(AppError::InvalidInput)?;
    let content_hash =
        shacl_validation::canonical_hash(&draft.shacl_document).map_err(AppError::InvalidInput)?;

    sqlx::query(
        "UPDATE metadata_schema_versions SET latest = false WHERE schema_id = $1 AND latest",
    )
    .bind(schema_id)
    .execute(&mut *tx)
    .await?;

    let new_version_id: Uuid = sqlx::query_scalar(
        "INSERT INTO metadata_schema_versions \
         (schema_id, version, label, shacl_document, target_classes, content_hash, \
          abstract_schema, extend_schema_ids, resolved_extend_version_ids, released_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
    )
    .bind(schema_id)
    .bind(new_version.to_string())
    .bind(&draft.label)
    .bind(&draft.shacl_document)
    .bind(&target_classes)
    .bind(&content_hash)
    .bind(draft.abstract_schema)
    .bind(&draft.extend_schema_ids)
    .bind(&resolved_extend_version_ids)
    .bind(&principal.display_name)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM metadata_schema_drafts WHERE schema_id = $1")
        .bind(schema_id)
        .execute(&mut *tx)
        .await?;
    let change = released(schema_id, Some(draft.label.clone()));
    audit::record(&mut tx, &principal, &change).await?;

    let graph_iri = rdf_index::metadata_schema_graph_iri(schema_id);
    if let Err(error) = state
        .triple_store
        .load_turtle(&graph_iri, &draft.shacl_document)
    {
        tx.rollback().await?;
        return Err(AppError::TripleStore(error));
    }
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(ReleasedVersion {
            id: new_version_id,
            version: new_version.to_string(),
        }),
    ))
}
