use auth_core::Principal;
use axum::Json;
use axum::extract::{Path, State};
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
use crate::error::{ApiErrorBody, AppError};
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
    audit::refuse_unless(
        &state.db,
        &principal,
        schema_policy::require_curator(&principal),
        refused_draft_change(AuditAction::SchemaDraftCreated, schema_id),
    )
    .await?;
    let change = draft_change(AuditAction::SchemaDraftCreated, schema_id, &request.label);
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

    let mut tx = state.db.begin().await?;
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
    .execute(&mut *tx)
    .await;

    match result {
        Ok(_) => {
            audit::record(&mut tx, &principal, &change).await?;
            tx.commit().await?;
            Ok(StatusCode::CREATED)
        }
        Err(sqlx::Error::Database(database_error)) if database_error.is_unique_violation() => Err(
            AppError::Conflict(format!("a draft is already open for schema {schema_id}")),
        ),
        Err(error) => Err(AppError::from(error)),
    }
}

/// What the audit log says about a refused `action` on `schema_id`'s draft. It keeps no name: the
/// label in the request is whatever the refused person sent, not something this FDP holds.
const fn refused_draft_change(action: AuditAction, schema_id: Uuid) -> Change {
    Change::new(action, RecordKind::Schema, schema_id, None)
}

/// What the audit log says `action` did to `schema_id`'s draft, named by the draft's label.
fn draft_change(action: AuditAction, schema_id: Uuid, label: &str) -> Change {
    Change::new(
        action,
        RecordKind::Schema,
        schema_id,
        Some(label.to_owned()),
    )
}

/// Which of a draft's parts an edit from `before` to `after` changes, by name, sorted: a subset of
/// `abstract_schema`, `extend_schema_ids`, `label` and `shacl_document`.
#[must_use]
pub fn draft_changes(before: &DraftRow, after: &DraftRequest) -> Vec<String> {
    [
        (
            "abstract_schema",
            before.abstract_schema != after.abstract_schema,
        ),
        (
            "extend_schema_ids",
            before.extend_schema_ids != after.extend_schema_ids,
        ),
        ("label", before.label != after.label),
        (
            "shacl_document",
            before.shacl_document != after.shacl_document,
        ),
    ]
    .into_iter()
    .filter(|(_, changed)| *changed)
    .map(|(name, _)| name.to_owned())
    .collect()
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
    audit::refuse_unless(
        &state.db,
        &principal,
        schema_policy::require_curator(&principal),
        refused_draft_change(AuditAction::SchemaDraftUpdated, schema_id),
    )
    .await?;
    ShaclValidator::from_turtle(&request.shacl_document).map_err(AppError::InvalidInput)?;
    schema_composition::require_shapes(
        &request.shacl_document,
        request.abstract_schema,
        &request.extend_schema_ids,
    )?;
    let existing = fetch(&state, schema_id).await?.ok_or(AppError::NotFound)?;
    schema_composition::resolve_current_extends(
        &state,
        &request.extend_schema_ids,
        Some(schema_id),
    )
    .await?;

    let mut tx = state.db.begin().await?;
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
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        &principal,
        &draft_change(AuditAction::SchemaDraftUpdated, schema_id, &request.label)
            .with_changed_fields(draft_changes(&existing, &request)),
    )
    .await?;
    tx.commit().await?;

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
    audit::refuse_unless(
        &state.db,
        &principal,
        schema_policy::require_curator(&principal),
        Change::new(
            AuditAction::SchemaDraftDiscarded,
            RecordKind::Schema,
            schema_id,
            None,
        ),
    )
    .await?;
    let mut tx = state.db.begin().await?;
    let label: String = sqlx::query_scalar(
        "DELETE FROM metadata_schema_drafts WHERE schema_id = $1 RETURNING label",
    )
    .bind(schema_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        &principal,
        &draft_change(AuditAction::SchemaDraftDiscarded, schema_id, &label),
    )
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

#[cfg(test)]
mod tests {
    use super::*;

    fn stored() -> DraftRow {
        DraftRow {
            schema_id: Uuid::nil(),
            label: "Datasets".to_owned(),
            shacl_document: "<urn:a> <urn:b> <urn:c> .".to_owned(),
            abstract_schema: false,
            extend_schema_ids: Vec::new(),
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    fn request(label: &str, abstract_schema: bool) -> DraftRequest {
        DraftRequest {
            label: label.to_owned(),
            shacl_document: "<urn:a> <urn:b> <urn:c> .".to_owned(),
            abstract_schema,
            extend_schema_ids: Vec::new(),
        }
    }

    #[test]
    fn draft_changes_names_only_what_differs() {
        assert!(draft_changes(&stored(), &request("Datasets", false)).is_empty());
        assert_eq!(
            draft_changes(&stored(), &request("Renamed", true)),
            ["abstract_schema", "label"]
        );
    }
}
