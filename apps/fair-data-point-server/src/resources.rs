use std::collections::HashMap;

use auth_core::{AuthzError, Principal};
use axum::Json;
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use shacl_validation::{ShaclValidator, ValidationReport};
use sqlx::{Postgres, QueryBuilder};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::audit::{self, AuditAction, Change, RecordKind};
use crate::error::AppError;
use crate::http_cache;
use crate::paging::{PageQuery, PageRequest};
use crate::rdf_index;
use crate::resource_facets::{self, Facet};
use crate::resource_fields;
use crate::resource_summary::{self, DerivedSummary};
use crate::schema_composition;
use crate::visibility;

#[derive(sqlx::FromRow, Clone)]
struct ResourceRow {
    id: Uuid,
    owner_subject: String,
    owner_name: Option<String>,
    rdf_document: String,
    state: String,
    title: Option<String>,
    description: Option<String>,
    types: Vec<String>,
    search_text: String,
    subject_iri: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

const RESOURCE_COLUMNS: &str = "id, owner_subject, owner_name, rdf_document, state, title, \
     description, types, search_text, subject_iri, created_at, updated_at";

/// One schema family a resource is currently linked to — only ever present here because the
/// resource's document conformed to `metadata_schema_version_id` the moment the link was made
/// (see the `resource_metadata_schemas` migration's module doc).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SchemaLink {
    schema_id: Uuid,
    metadata_schema_version_id: Uuid,
    version: String,
    label: String,
    /// Whether a newer version of this schema has been released since the link was made: the
    /// resource conforms to this one, and has not been checked against the newer.
    outdated: bool,
}

#[derive(sqlx::FromRow)]
struct SchemaLinkRow {
    resource_id: Uuid,
    schema_id: Uuid,
    metadata_schema_version_id: Uuid,
    version: String,
    label: String,
    latest: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ResourceSummary {
    id: Uuid,
    /// Whether the person asking submitted this resource; false for a caller who is not signed in.
    owned_by_me: bool,
    /// The owner's `preferred_username` when the resource was submitted, shown only to someone
    /// signed in (a username is personal data); absent otherwise, and for resources that predate
    /// it being stored. The owner's stable identity (`sub`) is never part of the answer.
    owner_name: Option<String>,
    state: String,
    /// What the resource is called, read from its own node (see `resource_summary`); absent when
    /// the document has no label-like property.
    title: Option<String>,
    description: Option<String>,
    /// The `rdf:type` IRIs of the resource's own node.
    types: Vec<String>,
    /// The IRI of the node the resource describes (the dataset, in a dataset's record); absent
    /// when that node is a blank node. Published records never share one (see `create`).
    subject_iri: Option<String>,
    /// Set only on a text search: an excerpt of where the term matched, when that was somewhere
    /// other than the title or description.
    match_snippet: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    schema_links: Vec<SchemaLink>,
}

fn to_summary(
    row: &ResourceRow,
    schema_links: Vec<SchemaLink>,
    viewer: Option<&Principal>,
) -> ResourceSummary {
    ResourceSummary {
        id: row.id,
        owned_by_me: viewer.is_some_and(|viewer| row.owner_subject == viewer.subject),
        owner_name: visibility::person_for(viewer, row.owner_name.as_ref()),
        state: row.state.clone(),
        title: row.title.clone(),
        description: row.description.clone(),
        types: row.types.clone(),
        subject_iri: row.subject_iri.clone(),
        match_snippet: None,
        created_at: row.created_at,
        updated_at: row.updated_at,
        schema_links,
    }
}

/// Batched (not per-resource) lookup of every current schema link for the given resources, to
/// avoid an N+1 query per row when building a list response.
async fn fetch_links(
    state: &AppState,
    resource_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<SchemaLink>>, AppError> {
    let rows: Vec<SchemaLinkRow> = sqlx::query_as(
        "SELECT rms.resource_id, msv.schema_id, msv.id AS metadata_schema_version_id, \
         msv.version, msv.label, msv.latest \
         FROM resource_metadata_schemas rms \
         JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
         WHERE rms.resource_id = ANY($1)",
    )
    .bind(resource_ids)
    .fetch_all(&state.db)
    .await?;

    let mut by_resource: HashMap<Uuid, Vec<SchemaLink>> = HashMap::new();
    for row in rows {
        by_resource
            .entry(row.resource_id)
            .or_default()
            .push(SchemaLink {
                schema_id: row.schema_id,
                metadata_schema_version_id: row.metadata_schema_version_id,
                version: row.version,
                label: row.label,
                outdated: !row.latest,
            });
    }
    Ok(by_resource)
}

async fn fetch_links_for_one(
    state: &AppState,
    resource_id: Uuid,
) -> Result<Vec<SchemaLink>, AppError> {
    Ok(fetch_links(state, &[resource_id])
        .await?
        .remove(&resource_id)
        .unwrap_or_default())
}

/// This service's own name for its privileged role — not `auth-core`'s concern (see that
/// crate's module doc): a role name is business policy specific to this service, not part of
/// the identity-provider-agnostic `Principal` contract. `federated-catalog-server` defines its own copy
/// rather than sharing this one, since the two services could diverge on role names later.
const ROLE_ADMIN: &str = "admin";

/// `Ok` if `principal` owns `resource` or holds the admin role; `Err(AuthzError::Forbidden)`
/// otherwise. Kept as a free function taking the resource row, not a method on `Principal` —
/// this is business policy for one resource kind, not an identity concept, so it belongs here
/// rather than bolted onto the IdP-agnostic identity type.
/// Whether `viewer` may read `resource` at all. A published record is open to anyone, signed in
/// or not; a draft only to whoever may edit it (its owner, or an admin). Anyone else is told it
/// does not exist, not that it is forbidden: a draft's existence is not theirs to learn either.
fn may_read(viewer: Option<&Principal>, resource: &ResourceRow) -> bool {
    resource.state == "published"
        || viewer.is_some_and(|viewer| authorize_edit(viewer, resource).is_ok())
}

/// What the audit log says `action` did to the stored `resource`, named by its title at the time.
fn change_to(action: AuditAction, resource: &ResourceRow) -> Change {
    Change::new(
        action,
        RecordKind::Resource,
        resource.id,
        resource.title.clone(),
    )
}

/// Allows `principal` to `action` the stored `resource`, or records the refusal and answers with
/// it.
async fn authorize_write(
    state: &AppState,
    principal: &Principal,
    resource: &ResourceRow,
    action: AuditAction,
) -> Result<(), AppError> {
    audit::refuse_unless(
        &state.db,
        principal,
        authorize_edit(principal, resource),
        change_to(action, resource),
    )
    .await
}

fn authorize_edit(principal: &Principal, resource: &ResourceRow) -> Result<(), AuthzError> {
    if principal.subject == resource.owner_subject || principal.has_role(ROLE_ADMIN) {
        Ok(())
    } else {
        Err(AuthzError::Forbidden)
    }
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SchemaIdsQuery {
    /// Comma-separated metadata schema family ids to validate/link against. Absent (`None`) and
    /// present-but-empty (`Some(String::new())`) are deliberately distinct on `update` — see its
    /// own doc comment.
    schema_ids: Option<String>,
    #[serde(default)]
    force: bool,
}

fn parse_schema_ids(raw: &str) -> Result<Vec<Uuid>, AppError> {
    raw.split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(|part| {
            part.parse::<Uuid>()
                .map_err(|error| AppError::InvalidRequest(format!("invalid schema id: {error}")))
        })
        .collect()
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SchemaValidationResult {
    schema_id: Uuid,
    conforms: bool,
    report: ValidationReport,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ResourceWriteResult {
    id: Uuid,
    results: Vec<SchemaValidationResult>,
}

/// One schema family a document is checked against, and which of its versions: a specific one
/// (the version an existing resource is already linked to) or, when `None`, the latest.
#[derive(Debug, Clone, Copy)]
struct SchemaTarget {
    schema_id: Uuid,
    version_id: Option<Uuid>,
}

/// Validates `rdf_document` against every one of `schema_ids`' current-latest version. Returns
/// one result per requested schema, alongside the version id a conforming result pins to.
async fn validate_against(
    state: &AppState,
    schema_ids: &[Uuid],
    rdf_document: &str,
) -> Result<Vec<(Uuid, SchemaValidationResult)>, AppError> {
    let targets: Vec<SchemaTarget> = schema_ids
        .iter()
        .map(|&schema_id| SchemaTarget {
            schema_id,
            version_id: None,
        })
        .collect();
    validate_targets(state, &targets, rdf_document).await
}

/// Validates `rdf_document` against each target's version (its latest where none is given).
/// Returns one result per target, alongside the version id a conforming result pins to.
async fn validate_targets(
    state: &AppState,
    targets: &[SchemaTarget],
    rdf_document: &str,
) -> Result<Vec<(Uuid, SchemaValidationResult)>, AppError> {
    let mut results = Vec::with_capacity(targets.len());
    for &SchemaTarget {
        schema_id,
        version_id,
    } in targets
    {
        let (version_id, shacl_document) = match version_id {
            Some(version_id) => (
                version_id,
                schema_composition::resolve_version_validation_shacl(state, schema_id, version_id)
                    .await?,
            ),
            None => schema_composition::resolve_validation_shacl(state, schema_id).await?,
        };
        let validator =
            ShaclValidator::from_turtle(&shacl_document).map_err(AppError::CorruptStoredSchema)?;
        let report = validator
            .validate_turtle(rdf_document)
            .map_err(AppError::InvalidInput)?;
        let conforms = report.conforms;
        results.push((
            version_id,
            SchemaValidationResult {
                schema_id,
                conforms,
                report,
            },
        ));
    }
    Ok(results)
}

/// Refuses to publish a record for `subject_iri` when another published record (other than
/// `except`) already describes it: two records for one dataset are two answers that can disagree,
/// and a catalogue that merges records by IRI (as a federation does) would blend them into one.
/// The existing record is named by its title so the person can find and edit that one instead. A blank-node subject
/// (`None`) has no identity to share and is never refused. Takes a transaction-scoped advisory
/// lock on the IRI first, so two concurrent saves of the same IRI cannot both pass the check.
///
/// # Errors
///
/// Returns [`AppError::Conflict`] naming (by title) the record that already describes
/// `subject_iri`.
async fn ensure_subject_unclaimed(
    tx: &mut sqlx::PgConnection,
    subject_iri: Option<&str>,
    except: Option<Uuid>,
) -> Result<(), AppError> {
    let Some(subject_iri) = subject_iri else {
        return Ok(());
    };
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(subject_iri)
        .execute(&mut *tx)
        .await?;
    let claimed: Option<Option<String>> = sqlx::query_scalar(
        "SELECT title FROM resources WHERE subject_iri = $1 AND state = 'published' \
         AND id IS DISTINCT FROM $2 ORDER BY created_at, id LIMIT 1",
    )
    .bind(subject_iri)
    .bind(except)
    .fetch_optional(&mut *tx)
    .await?;
    claimed.map_or(Ok(()), |title| {
        Err(AppError::Conflict(format!(
            "Another published record, \"{}\", already describes {subject_iri}. Edit that \
             record instead, or give this one a web address (IRI) of its own.",
            title.as_deref().unwrap_or("untitled")
        )))
    })
}

/// What an edit to resource `id` is checked against. `requested` absent means the schemas it is
/// linked to now; present (even empty) replaces that set. Either way a schema the resource is
/// already linked to is checked against the version it is linked to, not the latest: editing
/// content never moves a record to a newer version (that is `link_schema`'s job, asked for on its
/// own), and a requirement added in a later version can't block, or silently unlink, an edit to
/// a record that still meets its own version. A newly requested schema is checked against its
/// latest version, as when creating.
async fn edit_targets(
    conn: &mut sqlx::PgConnection,
    id: Uuid,
    requested: Option<&str>,
) -> Result<Vec<SchemaTarget>, AppError> {
    let linked: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT msv.schema_id, msv.id FROM resource_metadata_schemas rms \
         JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
         WHERE rms.resource_id = $1 ORDER BY msv.schema_id",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?;
    let schema_ids = match requested {
        Some(raw) => dedup(parse_schema_ids(raw)?),
        None => linked.iter().map(|&(schema_id, _)| schema_id).collect(),
    };
    let pinned: HashMap<Uuid, Uuid> = linked.into_iter().collect();
    Ok(schema_ids
        .into_iter()
        .map(|schema_id| SchemaTarget {
            schema_id,
            version_id: pinned.get(&schema_id).copied(),
        })
        .collect())
}

fn dedup(mut ids: Vec<Uuid>) -> Vec<Uuid> {
    ids.sort_unstable();
    ids.dedup();
    ids
}

fn requested_schema_ids(query: Option<&str>) -> Result<Vec<Uuid>, AppError> {
    Ok(dedup(match query {
        Some(raw) => parse_schema_ids(raw)?,
        None => Vec::new(),
    }))
}

/// Persists any rows in `results` that conform, linking `resource_id` to that schema's version.
/// The schema families `resource_id` is linked to now.
async fn linked_families(
    conn: &mut sqlx::PgConnection,
    resource_id: Uuid,
) -> Result<Vec<Uuid>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT DISTINCT msv.schema_id FROM resource_metadata_schemas rms \
         JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
         WHERE rms.resource_id = $1",
    )
    .bind(resource_id)
    .fetch_all(&mut *conn)
    .await
}

/// Replaces `resource_id`'s schema links with the conforming ones in `results`, and records a
/// link or unlink for every schema family that gained or lost one: a forced save that drops a
/// broken link is a change an admin must be able to find.
async fn relink(
    conn: &mut sqlx::PgConnection,
    principal: &Principal,
    resource_id: Uuid,
    title: Option<&String>,
    results: &[(Uuid, SchemaValidationResult)],
) -> Result<(), AppError> {
    let before = linked_families(conn, resource_id).await?;
    sqlx::query("DELETE FROM resource_metadata_schemas WHERE resource_id = $1")
        .bind(resource_id)
        .execute(&mut *conn)
        .await?;
    insert_conforming_links(conn, resource_id, results).await?;
    let after = linked_families(conn, resource_id).await?;
    let unlinked = before.iter().filter(|family| !after.contains(family));
    let linked = after.iter().filter(|family| !before.contains(family));
    let changes = unlinked
        .map(|_| AuditAction::ResourceSchemaUnlinked)
        .chain(linked.map(|_| AuditAction::ResourceSchemaLinked));
    for action in changes {
        let change = Change::new(action, RecordKind::Resource, resource_id, title.cloned());
        audit::record(conn, principal, &change).await?;
    }
    Ok(())
}

async fn insert_conforming_links(
    tx: &mut sqlx::PgConnection,
    resource_id: Uuid,
    results: &[(Uuid, SchemaValidationResult)],
) -> Result<(), AppError> {
    for (version_id, result) in results {
        if result.conforms {
            sqlx::query(
                "INSERT INTO resource_metadata_schemas (resource_id, metadata_schema_version_id) \
                 VALUES ($1, $2)",
            )
            .bind(resource_id)
            .bind(version_id)
            .execute(&mut *tx)
            .await?;
        }
    }
    Ok(())
}

/// Creates a resource, optionally checked against zero or more metadata schemas at once. The
/// resource is always persisted (even with zero schemas, or with `force` overriding failures) —
/// only schemas the document actually conforms to are ever linked; a non-conforming schema is
/// simply left unlinked rather than stored as a false claim. Without `force`, any requested
/// schema failing to conform blocks the whole request (nothing persisted, `422`).
#[utoipa::path(
    post,
    path = "/resources",
    operation_id = "create_resource",
    params(SchemaIdsQuery),
    request_body(content = String, content_type = "text/turtle"),
    responses(
        (status = StatusCode::CREATED, body = ResourceWriteResult),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = Vec<SchemaValidationResult>),
    )
)]
pub async fn create(
    State(state): State<AppState>,
    Query(query): Query<SchemaIdsQuery>,
    principal: Principal,
    rdf_document: String,
) -> Result<Response, AppError> {
    create_with_state(state, query, principal, rdf_document, "published").await
}

/// Creates a draft resource without indexing it into the triple store or making it visible in
/// list results yet. Same validate/link semantics as [`create`] otherwise.
#[utoipa::path(
    post,
    path = "/resources/draft",
    operation_id = "create_resource_draft",
    params(SchemaIdsQuery),
    request_body(content = String, content_type = "text/turtle"),
    responses(
        (status = StatusCode::CREATED, body = ResourceWriteResult),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = Vec<SchemaValidationResult>),
    )
)]
pub async fn create_draft(
    State(state): State<AppState>,
    Query(query): Query<SchemaIdsQuery>,
    principal: Principal,
    rdf_document: String,
) -> Result<Response, AppError> {
    create_with_state(state, query, principal, rdf_document, "draft").await
}

async fn create_with_state(
    state: AppState,
    query: SchemaIdsQuery,
    principal: Principal,
    rdf_document: String,
    resource_state: &str,
) -> Result<Response, AppError> {
    let schema_ids = requested_schema_ids(query.schema_ids.as_deref())?;
    let results = validate_against(&state, &schema_ids, &rdf_document).await?;

    if !query.force && results.iter().any(|(_, result)| !result.conforms) {
        let reports: Vec<SchemaValidationResult> =
            results.into_iter().map(|(_, result)| result).collect();
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(reports)).into_response());
    }

    let mut tx = state.db.begin().await?;
    let summary = resource_summary::derive(&rdf_document);
    if resource_state == "published" {
        ensure_subject_unclaimed(&mut tx, summary.subject_iri.as_deref(), None).await?;
    }
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO resources (rdf_document, owner_subject, owner_name, state, title, \
         description, types, search_text, subject_iri, summary_derived) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) RETURNING id",
    )
    .bind(&rdf_document)
    .bind(&principal.subject)
    .bind(&principal.display_name)
    .bind(resource_state)
    .bind(&summary.title)
    .bind(&summary.description)
    .bind(&summary.types)
    .bind(&summary.search_text)
    .bind(&summary.subject_iri)
    .fetch_one(&mut *tx)
    .await?;

    resource_fields::replace(&mut tx, id, &resource_fields::derive(&rdf_document)).await?;
    insert_conforming_links(&mut tx, id, &results).await?;
    let action = if resource_state == "published" {
        AuditAction::ResourceCreated
    } else {
        AuditAction::ResourceDraftCreated
    };
    audit::record(
        &mut tx,
        &principal,
        &Change::new(action, RecordKind::Resource, id, summary.title.clone()),
    )
    .await?;

    if resource_state == "published" {
        let graph_iri = rdf_index::resource_graph_iri(id);
        if let Err(error) = state.triple_store.load_turtle(&graph_iri, &rdf_document) {
            // Postgres is the source of truth; the store is a derived index. Rolling back the
            // transaction (rather than committing then compensating) means nothing is ever
            // visible to other connections in the first place if indexing fails.
            tx.rollback().await?;
            return Err(AppError::TripleStore(error));
        }
    }
    tx.commit().await?;

    let reports: Vec<SchemaValidationResult> = results.into_iter().map(|(_, r)| r).collect();
    Ok((
        StatusCode::CREATED,
        Json(ResourceWriteResult {
            id,
            results: reports,
        }),
    )
        .into_response())
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ForceQuery {
    #[serde(default)]
    force: bool,
}

/// Publishes a draft resource so it is indexed and included in normal list/search results. Every
/// schema currently linked to the draft is re-checked against that family's current-latest
/// version (which may have moved on since the draft was created); without `force`, a regression
/// blocks publishing entirely, otherwise the broken link is dropped and the rest re-pinned to
/// their fresh versions.
#[utoipa::path(
    post,
    path = "/resources/{id}/publish",
    operation_id = "publish_resource_draft",
    params(ForceQuery),
    responses(
        (status = StatusCode::NO_CONTENT),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = Vec<SchemaValidationResult>),
    )
)]
pub async fn publish(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(query): Query<ForceQuery>,
    principal: Principal,
) -> Result<Response, AppError> {
    let mut tx = state.db.begin().await?;
    let resource: ResourceRow = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1 FOR UPDATE"
    )))
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;

    if let Err(error) = authorize_edit(&principal, &resource) {
        // The refusal is recorded on another connection: hand this one back first, or a burst
        // of refusals could hold every connection while waiting for one more.
        tx.rollback().await?;
        let change = change_to(AuditAction::ResourcePublished, &resource);
        return Err(audit::refused(&state.db, &principal, change, error).await);
    }
    if resource.state != "draft" {
        return Err(AppError::Conflict(format!(
            "resource {id} is already published and does not need to be released"
        )));
    }
    ensure_subject_unclaimed(&mut tx, resource.subject_iri.as_deref(), Some(id)).await?;

    let families = linked_families(&mut tx, id).await?;
    let results = validate_against(&state, &families, &resource.rdf_document).await?;
    if !query.force && results.iter().any(|(_, result)| !result.conforms) {
        tx.rollback().await?;
        let reports: Vec<SchemaValidationResult> = results.into_iter().map(|(_, r)| r).collect();
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(reports)).into_response());
    }

    relink(&mut tx, &principal, id, resource.title.as_ref(), &results).await?;

    sqlx::query("UPDATE resources SET state = 'published' WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        &principal,
        &change_to(AuditAction::ResourcePublished, &resource),
    )
    .await?;

    let graph_iri = rdf_index::resource_graph_iri(id);
    if let Err(error) = state
        .triple_store
        .load_turtle(&graph_iri, &resource.rdf_document)
    {
        tx.rollback().await?;
        return Err(AppError::TripleStore(error));
    }
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT.into_response())
}

/// A dry run of `create`'s own SHACL checks, with no side effect either way: nothing is
/// persisted or indexed regardless of conformance. Lets `resource-editor`'s generated form
/// validate as the user fills it in, instead of only finding out on the real submit.
#[utoipa::path(
    post,
    path = "/resources/validate",
    operation_id = "validate_resource",
    params(SchemaIdsQuery),
    request_body(content = String, content_type = "text/turtle"),
    responses((status = StatusCode::OK, body = Vec<SchemaValidationResult>))
)]
pub async fn validate(
    State(state): State<AppState>,
    Query(query): Query<SchemaIdsQuery>,
    rdf_document: String,
) -> Result<Json<Vec<SchemaValidationResult>>, AppError> {
    let schema_ids = requested_schema_ids(query.schema_ids.as_deref())?;
    let results = validate_against(&state, &schema_ids, &rdf_document).await?;
    Ok(Json(results.into_iter().map(|(_, r)| r).collect()))
}

/// A dry run of [`update`]'s own checks on an edit to resource `id`, with no side effect: the
/// same schemas, each at the version `update` would check (the version the resource is linked
/// to, for a schema it is already linked to). Lets the edit form say whether saving would keep
/// the record matching its schemas before anything is saved.
#[utoipa::path(
    post,
    path = "/resources/{id}/validate",
    operation_id = "validate_resource_edit",
    params(SchemaIdsQuery),
    request_body(content = String, content_type = "text/turtle"),
    responses((status = StatusCode::OK, body = Vec<SchemaValidationResult>))
)]
pub async fn validate_edit(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(query): Query<SchemaIdsQuery>,
    principal: Principal,
    rdf_document: String,
) -> Result<Json<Vec<SchemaValidationResult>>, AppError> {
    let targets = {
        let mut conn = state.db.acquire().await?;
        let existing: ResourceRow = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1"
        )))
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or(AppError::NotFound)?;
        authorize_edit(&principal, &existing)?;
        edit_targets(&mut conn, id, query.schema_ids.as_deref()).await?
    };
    let results = validate_targets(&state, &targets, &rdf_document).await?;
    Ok(Json(results.into_iter().map(|(_, r)| r).collect()))
}

/// Replaces an existing resource's raw Turtle body. `schema_ids` absent means "re-check exactly
/// the schemas currently linked" (an edit shouldn't silently touch associations nobody asked
/// about); `schema_ids` present (even as an empty string) replaces the linked set outright — an
/// explicitly empty set is a normal, valid "this resource has no schema" state, not an error.
/// A schema the resource is already linked to is re-checked against the version it is linked to,
/// so an edit keeps the record on that version (see [`edit_targets`]). Without `force`, any
/// schema that would stop conforming blocks the whole edit; with `force`, the edit is saved and
/// the broken link is dropped (the client names the links it will drop before asking for this).
#[utoipa::path(
    put,
    path = "/resources/{id}",
    operation_id = "update_resource",
    params(SchemaIdsQuery),
    request_body(content = String, content_type = "text/turtle"),
    responses(
        (status = StatusCode::NO_CONTENT),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = Vec<SchemaValidationResult>),
    )
)]
pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(query): Query<SchemaIdsQuery>,
    principal: Principal,
    rdf_document: String,
) -> Result<Response, AppError> {
    let mut tx = state.db.begin().await?;

    // Locks the row for the rest of this transaction, so a concurrent update to the *same*
    // resource waits rather than racing to silently clobber this one's result.
    let existing: ResourceRow = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1 FOR UPDATE"
    )))
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;

    if let Err(error) = authorize_edit(&principal, &existing) {
        // As in `publish`: hand this connection back before the refusal takes another.
        tx.rollback().await?;
        let change = change_to(AuditAction::ResourceUpdated, &existing);
        return Err(audit::refused(&state.db, &principal, change, error).await);
    }

    let targets = edit_targets(&mut tx, id, query.schema_ids.as_deref()).await?;
    let results = validate_targets(&state, &targets, &rdf_document).await?;
    if !query.force && results.iter().any(|(_, result)| !result.conforms) {
        tx.rollback().await?;
        let reports: Vec<SchemaValidationResult> = results.into_iter().map(|(_, r)| r).collect();
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(reports)).into_response());
    }

    let summary = resource_summary::derive(&rdf_document);
    // Checked only when the edit changes which node the record describes, so two records that
    // already describe one IRI (from before this check) can still be edited apart or fixed.
    if existing.state == "published" && summary.subject_iri != existing.subject_iri {
        ensure_subject_unclaimed(&mut tx, summary.subject_iri.as_deref(), Some(id)).await?;
    }
    sqlx::query(
        "UPDATE resources SET rdf_document = $1, title = $2, description = $3, types = $4, \
         search_text = $5, subject_iri = $6, summary_derived = true, updated_at = now() \
         WHERE id = $7",
    )
    .bind(&rdf_document)
    .bind(&summary.title)
    .bind(&summary.description)
    .bind(&summary.types)
    .bind(&summary.search_text)
    .bind(&summary.subject_iri)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let fields = resource_fields::derive(&rdf_document);
    let changed = audit::changed_fields(&resource_fields::derive(&existing.rdf_document), &fields);
    resource_fields::replace(&mut tx, id, &fields).await?;

    let change = Change::new(
        AuditAction::ResourceUpdated,
        RecordKind::Resource,
        id,
        summary.title.clone(),
    );
    audit::record(&mut tx, &principal, &change.with_changed_fields(changed)).await?;
    relink(&mut tx, &principal, id, summary.title.as_ref(), &results).await?;

    if existing.state == "published" {
        let graph_iri = rdf_index::resource_graph_iri(id);
        if let Err(error) = state.triple_store.load_turtle(&graph_iri, &rdf_document) {
            // Abandon the transaction instead of restoring the old document by hand: the row is
            // still locked (FOR UPDATE) for the whole transaction, so there's no concurrent
            // writer to clobber, and letting Postgres revert atomically is simpler than reasoning
            // about a manual compensating write.
            tx.rollback().await?;
            return Err(AppError::TripleStore(error));
        }
    }
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Attempts to link `resource_id` to `schema_id`'s current-latest version. A link is only ever
/// created when the resource's stored document actually conforms — there is no way to force a
/// false link, unlike `create`/`update`'s override of a resource's own persistence.
#[utoipa::path(
    post,
    path = "/resources/{id}/schema-links/{schema_id}",
    operation_id = "link_resource_schema",
    responses(
        (status = StatusCode::CREATED),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = shacl_validation::ValidationReport),
    )
)]
pub async fn link_schema(
    State(state): State<AppState>,
    Path((id, schema_id)): Path<(Uuid, Uuid)>,
    principal: Principal,
) -> Result<Response, AppError> {
    let existing: ResourceRow = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1"
    )))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    authorize_write(
        &state,
        &principal,
        &existing,
        AuditAction::ResourceSchemaLinked,
    )
    .await?;

    let (version_id, shacl_document) =
        schema_composition::resolve_validation_shacl(&state, schema_id).await?;
    let validator =
        ShaclValidator::from_turtle(&shacl_document).map_err(AppError::CorruptStoredSchema)?;
    let report = validator
        .validate_turtle(&existing.rdf_document)
        .map_err(AppError::InvalidInput)?;
    if !report.conforms {
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(report)).into_response());
    }

    // Drops any link to a different (older) version of the same family first, so a resource
    // never ends up pinned to two versions of one family at once.
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "DELETE FROM resource_metadata_schemas WHERE resource_id = $1 AND \
         metadata_schema_version_id IN \
         (SELECT id FROM metadata_schema_versions WHERE schema_id = $2)",
    )
    .bind(id)
    .bind(schema_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO resource_metadata_schemas (resource_id, metadata_schema_version_id) \
         VALUES ($1, $2)",
    )
    .bind(id)
    .bind(version_id)
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        &principal,
        &change_to(AuditAction::ResourceSchemaLinked, &existing),
    )
    .await?;
    tx.commit().await?;

    Ok(StatusCode::CREATED.into_response())
}

/// Removes `resource_id`'s link to `schema_id` (any version), if one exists. Always succeeds
/// (idempotent) — a resource not linked to that schema is already the state being asked for.
#[utoipa::path(
    delete,
    path = "/resources/{id}/schema-links/{schema_id}",
    operation_id = "unlink_resource_schema",
    responses((status = StatusCode::NO_CONTENT))
)]
pub async fn unlink_schema(
    State(state): State<AppState>,
    Path((id, schema_id)): Path<(Uuid, Uuid)>,
    principal: Principal,
) -> Result<Response, AppError> {
    let existing: ResourceRow = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1"
    )))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    authorize_write(
        &state,
        &principal,
        &existing,
        AuditAction::ResourceSchemaUnlinked,
    )
    .await?;

    let mut tx = state.db.begin().await?;
    let removed = sqlx::query(
        "DELETE FROM resource_metadata_schemas WHERE resource_id = $1 AND \
         metadata_schema_version_id IN \
         (SELECT id FROM metadata_schema_versions WHERE schema_id = $2)",
    )
    .bind(id)
    .bind(schema_id)
    .execute(&mut *tx)
    .await?;
    // Asking to remove a link that isn't there changes nothing, so there is nothing to record.
    if removed.rows_affected() > 0 {
        audit::record(
            &mut tx,
            &principal,
            &change_to(AuditAction::ResourceSchemaUnlinked, &existing),
        )
        .await?;
    }
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT.into_response())
}

/// What a resource list can be ordered by.
#[derive(Debug, Clone, Copy, Default, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ResourceSort {
    /// When the resource was last changed.
    #[default]
    Updated,
    /// When the resource was first submitted.
    Created,
    /// The resource's title, ignoring case; resources with no title come last.
    Title,
}

#[derive(Debug, Clone, Copy, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SortDirection {
    Asc,
    Desc,
}

impl ResourceSort {
    /// The direction a reader expects when none is asked for: dates newest first, titles A to Z.
    const fn default_direction(self) -> SortDirection {
        match self {
            Self::Updated | Self::Created => SortDirection::Desc,
            Self::Title => SortDirection::Asc,
        }
    }

    /// The `ORDER BY` clause, built from fixed text only (never from the request), ending in the
    /// id so the order is total and a page boundary never reshuffles between requests.
    fn order_by(self, direction: Option<SortDirection>) -> &'static str {
        let direction = direction.unwrap_or_else(|| self.default_direction());
        match (self, direction) {
            (Self::Updated, SortDirection::Desc) => " ORDER BY r.updated_at DESC, r.id",
            (Self::Updated, SortDirection::Asc) => " ORDER BY r.updated_at ASC, r.id",
            (Self::Created, SortDirection::Desc) => " ORDER BY r.created_at DESC, r.id",
            (Self::Created, SortDirection::Asc) => " ORDER BY r.created_at ASC, r.id",
            (Self::Title, SortDirection::Asc) => {
                " ORDER BY LOWER(r.title) ASC NULLS LAST, r.updated_at DESC, r.id"
            }
            (Self::Title, SortDirection::Desc) => {
                " ORDER BY LOWER(r.title) DESC NULLS LAST, r.updated_at DESC, r.id"
            }
        }
    }
}

/// What narrows a list of resources, shared by the list itself and by the facet helpers that offer
/// values from the same resources. Parameters are repeated across [`ListQuery`] and
/// [`ScopeQuery`] rather than flattened, because `serde_urlencoded` cannot read a flattened
/// struct's booleans.
#[derive(Debug, Default)]
struct ScopeFilter {
    schema_ids: Vec<Uuid>,
    text: Option<String>,
    resource_type: Option<String>,
    owner_subject: Option<String>,
    no_schema: bool,
    no_description: bool,
    outdated_schema: bool,
    updated_before: Option<NaiveDate>,
    updated_since: Option<DateTime<Utc>>,
    /// Only a list offers this (not the facet endpoints), so it is set after [`ScopeFilter::new`].
    subject_iri: Option<String>,
}

/// The narrowing parameters as a request carries them, before they are checked.
#[allow(clippy::struct_excessive_bools)] // one flag per URL parameter, each independent
struct ScopeParams<'a> {
    schema_ids: Option<&'a str>,
    text: Option<&'a str>,
    resource_type: Option<String>,
    mine: bool,
    no_schema: bool,
    no_description: bool,
    outdated_schema: bool,
    updated_before: Option<NaiveDate>,
    updated_since: Option<DateTime<Utc>>,
}

impl ScopeFilter {
    /// Reads the narrowing parameters of a request.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::InvalidRequest`] for a malformed schema id, `no_schema` combined with
    /// `schema_ids` or `outdated_schema` (a resource cannot be linked to a schema and to none), or
    /// `mine` asked for by a caller who is not signed in (there is no one whose records to list).
    fn new(params: ScopeParams<'_>, viewer: Option<&Principal>) -> Result<Self, AppError> {
        let schema_ids = requested_schema_ids(params.schema_ids)?;
        let owner_subject = match (params.mine, viewer) {
            (false, _) => None,
            (true, Some(viewer)) => Some(viewer.subject.clone()),
            (true, None) => {
                return Err(AppError::InvalidRequest(
                    "mine lists the records of whoever is signed in; sign in to use it".to_owned(),
                ));
            }
        };
        if params.no_schema && !schema_ids.is_empty() {
            return Err(AppError::InvalidRequest(
                "no_schema cannot be combined with schema_ids".to_owned(),
            ));
        }
        if params.no_schema && params.outdated_schema {
            return Err(AppError::InvalidRequest(
                "no_schema cannot be combined with outdated_schema".to_owned(),
            ));
        }
        Ok(Self {
            schema_ids,
            text: params
                .text
                .map(str::trim)
                .filter(|term| !term.is_empty())
                .map(str::to_owned),
            resource_type: params.resource_type.filter(|iri| !iri.is_empty()),
            owner_subject,
            no_schema: params.no_schema,
            no_description: params.no_description,
            outdated_schema: params.outdated_schema,
            updated_before: params.updated_before,
            updated_since: params.updated_since,
            subject_iri: None,
        })
    }
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
#[allow(clippy::struct_excessive_bools)] // one flag per URL parameter, each independent
pub struct ListQuery {
    /// Comma-separated metadata schema family ids; a resource matching *any* of them is included.
    /// Absent or empty means unrestricted.
    schema_ids: Option<String>,
    /// Case-insensitive text matched against every literal in the resource's document.
    q: Option<String>,
    /// Only resources whose own node has this `rdf:type` IRI.
    #[serde(rename = "type")]
    #[param(rename = "type")]
    resource_type: Option<String>,
    /// Only the caller's own resources.
    #[serde(default)]
    mine: bool,
    /// Only resources linked to no schema. Cannot be combined with `schema_ids`.
    #[serde(default)]
    no_schema: bool,
    /// Only resources with no description.
    #[serde(default)]
    no_description: bool,
    /// Only resources linked to a schema version that a newer release has replaced.
    #[serde(default)]
    outdated_schema: bool,
    /// Only resources last updated before this day (UTC): what has gone stale.
    updated_before: Option<NaiveDate>,
    /// Only resources describing this IRI (their `subject_iri`): the other records of one
    /// dataset.
    subject_iri: Option<String>,
    /// Only resources changed after this moment (an RFC 3339 timestamp): what a client that keeps
    /// a copy has still to fetch. Pair it with `sort=updated`, the default, and read on from the
    /// last `updated_at` it saw.
    updated_since: Option<DateTime<Utc>>,
    /// What the list is ordered by. Absent means `updated`.
    #[param(inline)]
    sort: Option<ResourceSort>,
    /// Which way `sort` runs. Absent means newest first, or A to Z for `title`.
    #[param(inline)]
    direction: Option<SortDirection>,
    /// The page to return, counting from 1. Absent means the first.
    page: Option<u32>,
    /// How many resources a page holds, at most 100. Absent means 25.
    page_size: Option<u32>,
}

/// The narrowing parameters alone, for the endpoints that offer a facet its values from the
/// resources a list would draw on.
#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
#[allow(clippy::struct_excessive_bools)] // one flag per URL parameter, each independent
pub struct ScopeQuery {
    /// Comma-separated metadata schema family ids; a resource matching *any* of them is included.
    schema_ids: Option<String>,
    /// Case-insensitive text matched against every literal in the resource's document.
    q: Option<String>,
    /// Only resources whose own node has this `rdf:type` IRI.
    #[serde(rename = "type")]
    #[param(rename = "type")]
    resource_type: Option<String>,
    /// Only the caller's own resources.
    #[serde(default)]
    mine: bool,
    /// Only resources linked to no schema. Cannot be combined with `schema_ids`.
    #[serde(default)]
    no_schema: bool,
    /// Only resources with no description.
    #[serde(default)]
    no_description: bool,
    /// Only resources linked to a schema version that a newer release has replaced.
    #[serde(default)]
    outdated_schema: bool,
    /// Only resources last updated before this day (UTC).
    updated_before: Option<NaiveDate>,
    /// Only resources changed after this moment (an RFC 3339 timestamp).
    updated_since: Option<DateTime<Utc>>,
}

impl ScopeQuery {
    fn into_filter(self, viewer: Option<&Principal>) -> Result<ScopeFilter, AppError> {
        ScopeFilter::new(
            ScopeParams {
                schema_ids: self.schema_ids.as_deref(),
                text: self.q.as_deref(),
                resource_type: self.resource_type,
                mine: self.mine,
                no_schema: self.no_schema,
                no_description: self.no_description,
                outdated_schema: self.outdated_schema,
                updated_before: self.updated_before,
                updated_since: self.updated_since,
            },
            viewer,
        )
    }
}

/// The documented shape of the field filters a list takes. Never extracted (the server reads the
/// repeated parameters itself, see [`resource_facets`]); it exists so the `OpenAPI` document says
/// they are there.
#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
#[allow(dead_code)] // documentation only
pub struct FacetQuery {
    /// One picked value of a field, as `<field IRI>|<value>`. Repeat it to pick several: values of
    /// one field are alternatives, different fields must all match. At most 20 fields, 50 values
    /// each.
    #[param(style = Form, explode)]
    facet_value: Option<Vec<String>>,
    /// A range on a field, as `<field IRI>|<from>|<to>`, both ends included and an empty end open.
    /// The bounds are two dates (`YYYY-MM-DD`) or two numbers.
    #[param(style = Form, explode)]
    facet_range: Option<Vec<String>>,
}

/// Everything a list is narrowed, ordered and sliced by.
struct ListFilter {
    scope: ScopeFilter,
    sort: ResourceSort,
    direction: Option<SortDirection>,
    /// The field filters; a resource must meet every one.
    facets: Vec<Facet>,
}

/// One page of resources, and how many there are in all.
#[derive(Debug, Serialize, ToSchema)]
pub struct ResourcePage {
    items: Vec<ResourceSummary>,
    /// How many resources match across every page.
    total: i64,
    page: u32,
    page_size: u32,
}

/// The query pairs of a request, for the repeated parameters `Query` cannot read.
fn query_pairs(raw: Option<&str>) -> Result<Vec<(String, String)>, AppError> {
    serde_urlencoded::from_str(raw.unwrap_or_default())
        .map_err(|error| AppError::InvalidRequest(format!("malformed query string: {error}")))
}

/// Lists published resources, one page at a time, narrowed by any combination of schema, text,
/// type, ownership, age and field filters, in the requested order. The field filters are run in
/// the triple store and the result is paged here, so a page is always cut from the narrowed list.
/// A resource matching `schema_ids` is linked to any released version of one of those families.
#[utoipa::path(
    get,
    path = "/resources",
    operation_id = "list_resources",
    params(ListQuery, FacetQuery),
    responses((status = StatusCode::OK, body = ResourcePage)),
    security((), ("bearerAuth" = []))
)]
pub async fn list(
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
    RawQuery(raw): RawQuery,
    viewer: Option<Principal>,
) -> Result<Json<ResourcePage>, AppError> {
    let page = PageRequest::new(query.page, query.page_size)?;
    let scope = ScopeFilter::new(
        ScopeParams {
            schema_ids: query.schema_ids.as_deref(),
            text: query.q.as_deref(),
            resource_type: query.resource_type,
            mine: query.mine,
            no_schema: query.no_schema,
            no_description: query.no_description,
            outdated_schema: query.outdated_schema,
            updated_before: query.updated_before,
            updated_since: query.updated_since,
        },
        viewer.as_ref(),
    )?;
    let filter = ListFilter {
        scope: ScopeFilter {
            subject_iri: query.subject_iri.filter(|iri| !iri.is_empty()),
            ..scope
        },
        sort: query.sort.unwrap_or_default(),
        direction: query.direction,
        facets: resource_facets::parse(&query_pairs(raw.as_deref())?)?,
    };
    list_resources(&state, &filter, page, viewer.as_ref()).await
}

/// Lists every published resource currently linked to `schema_id` (any released version of that
/// family), one page at a time — a filtered view over the same data as [`list`], kept as its own
/// route since a schema's own page links here directly.
#[utoipa::path(
    get,
    path = "/metadata-schemas/{schema_id}/resources",
    operation_id = "list_resources_for_schema",
    params(PageQuery),
    responses((status = StatusCode::OK, body = ResourcePage))
)]
pub async fn list_for_schema(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    Query(query): Query<PageQuery>,
    viewer: Option<Principal>,
) -> Result<Json<ResourcePage>, AppError> {
    let page = query.request()?;
    let filter = ListFilter {
        scope: ScopeFilter {
            schema_ids: vec![schema_id],
            ..ScopeFilter::default()
        },
        sort: ResourceSort::default(),
        direction: None,
        facets: Vec::new(),
    };
    list_resources(&state, &filter, page, viewer.as_ref()).await
}

/// Appends the conditions of `filter` to a query over `resources r` that already holds a `WHERE`.
fn push_conditions(query: &mut QueryBuilder<Postgres>, scope: &ScopeFilter) {
    if !scope.schema_ids.is_empty() {
        query.push(
            " AND EXISTS (SELECT 1 FROM resource_metadata_schemas rms \
             JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
             WHERE rms.resource_id = r.id AND msv.schema_id = ANY(",
        );
        query.push_bind(scope.schema_ids.clone());
        query.push("))");
    }
    if scope.no_schema {
        query.push(
            " AND NOT EXISTS (SELECT 1 FROM resource_metadata_schemas rms \
             WHERE rms.resource_id = r.id)",
        );
    }
    if scope.no_description {
        query.push(" AND r.description IS NULL");
    }
    if scope.outdated_schema {
        query.push(
            " AND EXISTS (SELECT 1 FROM resource_metadata_schemas rms \
             JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
             WHERE rms.resource_id = r.id AND NOT msv.latest)",
        );
    }
    if let Some(moment) = scope.updated_since {
        query.push(" AND r.updated_at > ");
        query.push_bind(moment);
    }
    if let Some(day) = scope.updated_before {
        // The start of that day in UTC, so "before 1 January" excludes everything from the 1st.
        query.push(" AND r.updated_at < (");
        query.push_bind(day);
        query.push("::date)::timestamp AT TIME ZONE 'UTC'");
    }
    if let Some(term) = &scope.text {
        query.push(" AND r.search_text ILIKE ");
        query.push_bind(resource_summary::like_pattern(term));
    }
    if let Some(resource_type) = &scope.resource_type {
        query.push(" AND ");
        query.push_bind(resource_type.clone());
        query.push(" = ANY(r.types)");
    }
    if let Some(owner) = &scope.owner_subject {
        query.push(" AND r.owner_subject = ");
        query.push_bind(owner.clone());
    }
    if let Some(subject_iri) = &scope.subject_iri {
        query.push(" AND r.subject_iri = ");
        query.push_bind(subject_iri.clone());
    }
}

async fn list_resources(
    state: &AppState,
    filter: &ListFilter,
    page: PageRequest,
    viewer: Option<&Principal>,
) -> Result<Json<ResourcePage>, AppError> {
    let mut count: QueryBuilder<Postgres> =
        QueryBuilder::new("SELECT COUNT(*) FROM resources r WHERE r.state = 'published'");
    push_conditions(&mut count, &filter.scope);
    resource_facets::push_conditions(&mut count, &filter.facets);
    let total: i64 = count.build_query_scalar().fetch_one(&state.db).await?;

    let mut query: QueryBuilder<Postgres> = QueryBuilder::new(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources r WHERE r.state = 'published'"
    ));
    push_conditions(&mut query, &filter.scope);
    resource_facets::push_conditions(&mut query, &filter.facets);
    query.push(filter.sort.order_by(filter.direction));
    query.push(" LIMIT ");
    query.push_bind(page.limit());
    query.push(" OFFSET ");
    query.push_bind(page.offset());
    let rows: Vec<ResourceRow> = query.build_query_as().fetch_all(&state.db).await?;

    let resource_ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let mut links = fetch_links(state, &resource_ids).await?;
    let items = rows
        .iter()
        .map(|row| {
            let mut summary = to_summary(row, links.remove(&row.id).unwrap_or_default(), viewer);
            summary.match_snippet = filter.scope.text.as_deref().and_then(|term| {
                resource_summary::snippet(
                    &row.search_text,
                    term,
                    row.title.as_deref(),
                    row.description.as_deref(),
                )
            });
            summary
        })
        .collect();
    Ok(Json(ResourcePage {
        items,
        total,
        page: page.page(),
        page_size: page.page_size(),
    }))
}

/// How many values a facet is offered at once; narrowing by text finds the rest.
const FACET_VALUES_LIMIT: i64 = 50;

/// A query over the field values of the published resources the scope draws on (every field filter
/// left out), starting at its `WHERE`: `select` is what to read from the table `f`.
fn scoped_field_query(select: &str, scope: &ScopeFilter) -> QueryBuilder<Postgres> {
    let mut query = QueryBuilder::new(format!(
        "SELECT {select} FROM resource_field_values f JOIN resources r ON r.id = f.resource_id \
         WHERE r.state = 'published'"
    ));
    push_conditions(&mut query, scope);
    query
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct FacetValuesQuery {
    /// The field's IRI.
    field: String,
    /// Only values containing this text, ignoring case.
    contains: Option<String>,
}

/// The values a field has, for a facet to offer.
#[derive(Debug, Serialize, ToSchema)]
pub struct FacetValues {
    values: Vec<String>,
    /// Whether `values` is all of them; `false` when more exist than are offered.
    complete: bool,
}

/// The values `field` has across the resources the scope draws on: at most 50, sorted, optionally
/// narrowed to those containing `contains`.
#[utoipa::path(
    get,
    path = "/resources/facets/values",
    operation_id = "list_facet_values",
    params(FacetValuesQuery, ScopeQuery),
    responses((status = StatusCode::OK, body = FacetValues)),
    security((), ("bearerAuth" = []))
)]
pub async fn facet_values(
    State(state): State<AppState>,
    Query(facet): Query<FacetValuesQuery>,
    Query(scope): Query<ScopeQuery>,
    viewer: Option<Principal>,
) -> Result<Json<FacetValues>, AppError> {
    resource_facets::checked_field(&facet.field)?;
    let contains = resource_facets::checked_contains(facet.contains.as_deref())?;
    let scope = scope.into_filter(viewer.as_ref())?;

    let mut query = scoped_field_query("DISTINCT f.value", &scope);
    query.push(" AND f.field = ");
    query.push_bind(facet.field);
    // A value longer than a facet may carry can never be picked, so it is not offered.
    query.push(" AND char_length(f.value) <= ");
    query.push_bind(i32::try_from(resource_facets::MAX_VALUE_CHARS).unwrap_or(i32::MAX));
    if let Some(text) = contains {
        query.push(" AND f.value ILIKE ");
        query.push_bind(resource_summary::like_pattern(&text));
    }
    // One more than offered, to tell whether there are more.
    query.push(" ORDER BY f.value LIMIT ");
    query.push_bind(FACET_VALUES_LIMIT + 1);
    let mut values: Vec<String> = query.build_query_scalar().fetch_all(&state.db).await?;

    let complete = i64::try_from(values.len()).is_ok_and(|count| count <= FACET_VALUES_LIMIT);
    values.truncate(usize::try_from(FACET_VALUES_LIMIT).unwrap_or(usize::MAX));
    Ok(Json(FacetValues { values, complete }))
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct FacetFieldQuery {
    /// The field's IRI.
    field: String,
}

/// The smallest and largest number a field has; both absent when it has none.
#[derive(Debug, Serialize, ToSchema)]
pub struct FacetBounds {
    min: Option<f64>,
    max: Option<f64>,
}

/// The smallest and largest number `field` has across the resources the scope draws on.
#[utoipa::path(
    get,
    path = "/resources/facets/bounds",
    operation_id = "get_facet_bounds",
    params(FacetFieldQuery, ScopeQuery),
    responses((status = StatusCode::OK, body = FacetBounds)),
    security((), ("bearerAuth" = []))
)]
pub async fn facet_bounds(
    State(state): State<AppState>,
    Query(facet): Query<FacetFieldQuery>,
    Query(scope): Query<ScopeQuery>,
    viewer: Option<Principal>,
) -> Result<Json<FacetBounds>, AppError> {
    resource_facets::checked_field(&facet.field)?;
    let scope = scope.into_filter(viewer.as_ref())?;

    let mut query = scoped_field_query(
        "CAST(MIN(f.value_number) AS float8), CAST(MAX(f.value_number) AS float8)",
        &scope,
    );
    query.push(" AND f.field = ");
    query.push_bind(facet.field);
    let (min, max): (Option<f64>, Option<f64>) =
        query.build_query_as().fetch_one(&state.db).await?;
    Ok(Json(FacetBounds { min, max }))
}

/// The properties the resources the scope draws on have values for: the fields a facet can find
/// something with.
#[utoipa::path(
    get,
    path = "/resources/facets/used-fields",
    operation_id = "list_used_fields",
    params(ScopeQuery),
    responses((status = StatusCode::OK, body = Vec<String>)),
    security((), ("bearerAuth" = []))
)]
pub async fn used_fields(
    State(state): State<AppState>,
    Query(scope): Query<ScopeQuery>,
    viewer: Option<Principal>,
) -> Result<Json<Vec<String>>, AppError> {
    let scope = scope.into_filter(viewer.as_ref())?;
    let mut query = scoped_field_query("DISTINCT f.field", &scope);
    query.push(" ORDER BY f.field");
    Ok(Json(query.build_query_scalar().fetch_all(&state.db).await?))
}

/// One `rdf:type` and how many published resources have it as the type of their own node.
#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct ResourceTypeCount {
    pub iri: String,
    pub count: i64,
}

/// The resource types in use, most common first, counting published resources only; at most
/// `limit` of them, or all of them for `None`.
///
/// # Errors
/// Returns an error if the query fails.
pub async fn published_type_counts(
    db: &sqlx::PgPool,
    limit: Option<i64>,
) -> Result<Vec<ResourceTypeCount>, sqlx::Error> {
    // `LIMIT NULL` is no limit at all.
    sqlx::query_as(
        "SELECT resource_type AS iri, COUNT(*) AS count \
         FROM resources, unnest(types) AS resource_type \
         WHERE state = 'published' GROUP BY resource_type ORDER BY count DESC, resource_type \
         LIMIT $1",
    )
    .bind(limit)
    .fetch_all(db)
    .await
}

/// The resource types in use, most common first: what the catalogue's type filter offers.
#[utoipa::path(
    get,
    path = "/resources/types",
    operation_id = "list_resource_types",
    responses((status = StatusCode::OK, body = Vec<ResourceTypeCount>)),
    security((), ("bearerAuth" = []))
)]
pub async fn list_types(
    State(state): State<AppState>,
) -> Result<Json<Vec<ResourceTypeCount>>, AppError> {
    Ok(Json(published_type_counts(&state.db, None).await?))
}

/// Derives the summary columns of every resource that predates them.
///
/// See the `0008_resource_summary_fields` migration. Run once at startup; a no-op once every row
/// is derived, since saving always derives.
///
/// # Errors
/// Returns an error if reading or updating the rows fails.
pub async fn backfill_summaries(db: &sqlx::PgPool) -> Result<usize, sqlx::Error> {
    let pending: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT id, rdf_document FROM resources WHERE NOT summary_derived")
            .fetch_all(db)
            .await?;
    for (id, rdf_document) in &pending {
        let DerivedSummary {
            title,
            description,
            types,
            search_text,
            subject_iri,
        } = resource_summary::derive(rdf_document);
        sqlx::query(
            "UPDATE resources SET title = $1, description = $2, types = $3, search_text = $4, \
             subject_iri = $5, summary_derived = true WHERE id = $6",
        )
        .bind(title)
        .bind(description)
        .bind(types)
        .bind(search_text)
        .bind(subject_iri)
        .bind(id)
        .execute(db)
        .await?;
    }
    Ok(pending.len())
}

/// Everything besides the record that its answer depends on, as one piece of text for the
/// validator: the representation asked for, who asks, and the schema links as they stand.
fn answer_key(accept: &str, viewer: Option<&Principal>, links: &[SchemaLink]) -> String {
    let links: Vec<String> = links
        .iter()
        .map(|link| format!("{}:{}", link.metadata_schema_version_id, link.outdated))
        .collect();
    // An anonymous caller has no subject; a real one is never empty, so the two never collide.
    let viewer = viewer.map_or("", |viewer| viewer.subject.as_str());
    format!("{accept}|{viewer}|{}", links.join(","))
}

#[utoipa::path(
    get,
    path = "/resources/{id}",
    operation_id = "get_resource",
    responses(
        (status = StatusCode::OK, body = ResourceSummary, content_type = "application/json",
            description = "The resource, with `ETag` and `Last-Modified` that change whenever it is saved"),
        (status = StatusCode::NOT_MODIFIED,
            description = "The `If-None-Match` the client sent names the current version: nothing to fetch again"),
    ),
    security((), ("bearerAuth" = []))
)]
pub async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    viewer: Option<Principal>,
) -> Result<Response, AppError> {
    let row: ResourceRow = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1"
    )))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .filter(|row| may_read(viewer.as_ref(), row))
    .ok_or(AppError::NotFound)?;

    let links = fetch_links_for_one(&state, id).await?;

    // A client that keeps a copy asks whether it is still current before fetching it again. What
    // the answer says is more than the record's own `updated_at`: a link to a schema is made and
    // dropped without touching it, "outdated" changes when a newer version is released, and "mine"
    // depends on who asks. The validator names all of that, and the representation asked for.
    let etag = http_cache::weak_etag(
        row.updated_at,
        &answer_key(http_cache::accept_of(&headers), viewer.as_ref(), &links),
    );
    if http_cache::client_copy_is_current(&headers, &etag) {
        return Ok(http_cache::not_modified(&etag, row.updated_at));
    }

    let response = rdf_negotiation::negotiate(
        &headers,
        &row.rdf_document,
        || to_summary(&row, links, viewer.as_ref()),
        AppError::CorruptStoredResource,
    )?;
    Ok(http_cache::with_validators(response, &etag, row.updated_at))
}

/// The shapes resource `id` is checked against when it is edited: every schema version it is
/// linked to, each as released (with what it extended then), merged into one shapes graph. The
/// edit form is built from this, so it asks for what every profile the record meets requires (a
/// DCAT-AP theme typed as a concept, say, which Health-RI does not ask for) and an edit made
/// through it keeps every link. `update` checks the same versions, each on its own. An empty
/// graph for a record linked to no schema. A plain route, like the schemas' own effective
/// shapes: there is no fixed JSON body for arbitrary merged shapes.
pub async fn get_effective_shacl(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    viewer: Option<Principal>,
) -> Result<Response, AppError> {
    let readable = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1"
    )))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .is_some_and(|row: ResourceRow| may_read(viewer.as_ref(), &row));
    if !readable {
        return Err(AppError::NotFound);
    }
    let version_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT metadata_schema_version_id FROM resource_metadata_schemas WHERE resource_id = $1 \
         ORDER BY metadata_schema_version_id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let merged = schema_composition::merge_released_versions(&state, &version_ids).await?;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, AppError::CorruptStoredSchema)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{
        AuthzError, DateTime, Postgres, Principal, QueryBuilder, ResourceRow, ResourceSort,
        ScopeFilter, ScopeParams, SortDirection, Utc, Uuid, authorize_edit, may_read,
        push_conditions, to_summary,
    };
    use std::collections::HashSet;

    fn principal(subject: &str, roles: &[&str]) -> Principal {
        Principal {
            subject: subject.to_owned(),
            email: None,
            display_name: None,
            roles: roles
                .iter()
                .map(|role| (*role).to_owned())
                .collect::<HashSet<_>>(),
        }
    }

    fn resource(owner_subject: &str) -> ResourceRow {
        ResourceRow {
            id: uuid::Uuid::nil(),
            owner_subject: owner_subject.to_owned(),
            owner_name: None,
            rdf_document: String::new(),
            state: "published".to_owned(),
            title: None,
            description: None,
            types: Vec::new(),
            search_text: String::new(),
            subject_iri: None,
            created_at: DateTime::<Utc>::MIN_UTC,
            updated_at: DateTime::<Utc>::MIN_UTC,
        }
    }

    #[test]
    fn owner_can_edit_their_own_resource() {
        let resource = resource("alice");
        let alice = principal("alice", &[]);
        assert!(authorize_edit(&alice, &resource).is_ok());
    }

    #[test]
    fn admin_can_edit_any_resource() {
        let resource = resource("alice");
        let admin = principal("bob", &["admin"]);
        assert!(authorize_edit(&admin, &resource).is_ok());
    }

    #[test]
    fn non_owner_non_admin_is_forbidden() {
        let resource = resource("alice");
        let bob = principal("bob", &[]);
        assert!(matches!(
            authorize_edit(&bob, &resource),
            Err(AuthzError::Forbidden)
        ));
    }

    #[test]
    fn dates_default_to_newest_first_and_titles_to_a_to_z() {
        assert!(
            ResourceSort::Updated
                .order_by(None)
                .contains("updated_at DESC")
        );
        assert!(
            ResourceSort::Created
                .order_by(None)
                .contains("created_at DESC")
        );
        assert!(
            ResourceSort::Title
                .order_by(None)
                .contains("LOWER(r.title) ASC")
        );
    }

    #[test]
    fn an_explicit_direction_overrides_the_default() {
        assert!(
            ResourceSort::Updated
                .order_by(Some(SortDirection::Asc))
                .contains("updated_at ASC")
        );
        assert!(
            ResourceSort::Title
                .order_by(Some(SortDirection::Desc))
                .contains("LOWER(r.title) DESC")
        );
    }

    #[test]
    fn every_ordering_ends_in_the_id_so_pages_never_reshuffle() {
        for sort in [
            ResourceSort::Updated,
            ResourceSort::Created,
            ResourceSort::Title,
        ] {
            for direction in [None, Some(SortDirection::Asc), Some(SortDirection::Desc)] {
                assert!(sort.order_by(direction).ends_with(", r.id"));
            }
        }
    }

    #[test]
    fn untitled_resources_come_last_either_way() {
        for direction in [SortDirection::Asc, SortDirection::Desc] {
            assert!(
                ResourceSort::Title
                    .order_by(Some(direction))
                    .contains("NULLS LAST")
            );
        }
    }

    fn params() -> ScopeParams<'static> {
        ScopeParams {
            schema_ids: None,
            text: None,
            resource_type: None,
            mine: false,
            no_schema: false,
            no_description: false,
            outdated_schema: false,
            updated_before: None,
            updated_since: None,
        }
    }

    #[test]
    fn no_schema_cannot_be_combined_with_a_schema_or_an_outdated_one() {
        let someone = principal("someone", &[]);
        let id = Uuid::new_v4().to_string();
        assert!(
            ScopeFilter::new(
                ScopeParams {
                    no_schema: true,
                    schema_ids: Some(&id),
                    ..params()
                },
                Some(&someone)
            )
            .is_err()
        );
        assert!(
            ScopeFilter::new(
                ScopeParams {
                    no_schema: true,
                    outdated_schema: true,
                    ..params()
                },
                Some(&someone)
            )
            .is_err()
        );
    }

    fn sql_for(scope: &ScopeFilter) -> String {
        let mut query: QueryBuilder<Postgres> =
            QueryBuilder::new("SELECT 1 FROM resources r WHERE TRUE");
        push_conditions(&mut query, scope);
        query.sql().as_str().to_owned()
    }

    #[test]
    fn the_needs_attention_filters_are_conditions_on_the_resource_and_its_links() {
        let someone = principal("someone", &[]);
        let scope = ScopeFilter::new(
            ScopeParams {
                no_description: true,
                outdated_schema: true,
                ..params()
            },
            Some(&someone),
        )
        .expect("valid");
        let sql = sql_for(&scope);
        assert!(sql.contains("r.description IS NULL"));
        assert!(sql.contains("NOT msv.latest"));
    }

    #[test]
    fn changed_since_is_a_bound_timestamp_never_written_into_the_sql() {
        let someone = principal("someone", &[]);
        let moment = DateTime::parse_from_rfc3339("2026-11-13T12:00:00Z")
            .expect("a timestamp")
            .with_timezone(&Utc);
        let scope = ScopeFilter::new(
            ScopeParams {
                updated_since: Some(moment),
                ..params()
            },
            Some(&someone),
        )
        .expect("valid");
        let sql = sql_for(&scope);
        assert!(sql.contains("r.updated_at > $1"));
        assert!(!sql.contains("2026"));
    }

    #[test]
    fn a_summary_says_whether_the_viewer_owns_it_and_never_who_does() {
        let row = resource("owner-sub");
        let mine = to_summary(&row, Vec::new(), Some(&principal("owner-sub", &[])));
        let theirs = to_summary(&row, Vec::new(), Some(&principal("someone-else", &[])));
        assert!(mine.owned_by_me);
        assert!(!theirs.owned_by_me);
        let json = serde_json::to_string(&theirs).expect("serializes");
        assert!(!json.contains("owner-sub"));
    }

    #[test]
    fn an_anonymous_viewer_owns_nothing_and_is_not_told_who_does() {
        let mut row = resource("owner-sub");
        row.owner_name = Some("testuser".to_owned());
        let anonymous = to_summary(&row, Vec::new(), None);
        assert!(!anonymous.owned_by_me);
        let json = serde_json::to_string(&anonymous).expect("serializes");
        assert!(!json.contains("testuser"));
        let signed_in = to_summary(&row, Vec::new(), Some(&principal("someone", &[])));
        let json = serde_json::to_string(&signed_in).expect("serializes");
        assert!(json.contains("testuser"));
    }

    #[test]
    fn a_published_record_is_open_to_anyone_and_a_draft_only_to_who_may_edit_it() {
        let published = resource("owner-sub");
        assert!(may_read(None, &published));
        let mut draft = resource("owner-sub");
        draft.state = "draft".to_owned();
        assert!(!may_read(None, &draft));
        assert!(!may_read(Some(&principal("someone-else", &[])), &draft));
        assert!(may_read(Some(&principal("owner-sub", &[])), &draft));
        assert!(may_read(Some(&principal("an-admin", &["admin"])), &draft));
    }

    #[test]
    fn mine_needs_someone_signed_in() {
        assert!(
            ScopeFilter::new(
                ScopeParams {
                    mine: true,
                    ..params()
                },
                None
            )
            .is_err()
        );
        assert!(
            ScopeFilter::new(
                ScopeParams {
                    mine: true,
                    ..params()
                },
                Some(&principal("someone", &[]))
            )
            .is_ok()
        );
    }
}
