use std::collections::HashMap;

use auth_core::{AuthzError, Principal};
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use shacl_validation::{ShaclValidator, ValidationReport};
use sqlx::{Postgres, QueryBuilder};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::rdf_index;
use crate::resource_summary::{self, DerivedSummary};
use crate::schema_composition;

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
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

const RESOURCE_COLUMNS: &str = "id, owner_subject, owner_name, rdf_document, state, title, \
     description, types, search_text, created_at, updated_at";

/// One schema family a resource is currently linked to — only ever present here because the
/// resource's document conformed to `metadata_schema_version_id` the moment the link was made
/// (see the `resource_metadata_schemas` migration's module doc).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SchemaLink {
    schema_id: Uuid,
    metadata_schema_version_id: Uuid,
    version: String,
    label: String,
}

#[derive(sqlx::FromRow)]
struct SchemaLinkRow {
    resource_id: Uuid,
    schema_id: Uuid,
    metadata_schema_version_id: Uuid,
    version: String,
    label: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ResourceSummary {
    id: Uuid,
    owner_subject: String,
    /// The owner's `preferred_username` when the resource was submitted; absent for resources that
    /// predate it being stored.
    owner_name: Option<String>,
    state: String,
    /// What the resource is called, read from its own node (see `resource_summary`); absent when
    /// the document has no label-like property.
    title: Option<String>,
    description: Option<String>,
    /// The `rdf:type` IRIs of the resource's own node.
    types: Vec<String>,
    /// Set only on a text search: an excerpt of where the term matched, when that was somewhere
    /// other than the title or description.
    match_snippet: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    schema_links: Vec<SchemaLink>,
}

fn to_summary(row: &ResourceRow, schema_links: Vec<SchemaLink>) -> ResourceSummary {
    ResourceSummary {
        id: row.id,
        owner_subject: row.owner_subject.clone(),
        owner_name: row.owner_name.clone(),
        state: row.state.clone(),
        title: row.title.clone(),
        description: row.description.clone(),
        types: row.types.clone(),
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
         msv.version, msv.label \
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

/// Validates `rdf_document` against every one of `schema_ids`' current-latest version. Returns
/// one result per requested schema, alongside the version id a conforming result pins to.
async fn validate_against(
    state: &AppState,
    schema_ids: &[Uuid],
    rdf_document: &str,
) -> Result<Vec<(Uuid, SchemaValidationResult)>, AppError> {
    let mut results = Vec::with_capacity(schema_ids.len());
    for &schema_id in schema_ids {
        let (version_id, shacl_document) =
            schema_composition::resolve_validation_shacl(state, schema_id).await?;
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
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO resources (rdf_document, owner_subject, owner_name, state, title, \
         description, types, search_text, summary_derived) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true) RETURNING id",
    )
    .bind(&rdf_document)
    .bind(&principal.subject)
    .bind(&principal.display_name)
    .bind(resource_state)
    .bind(&summary.title)
    .bind(&summary.description)
    .bind(&summary.types)
    .bind(&summary.search_text)
    .fetch_one(&mut *tx)
    .await?;

    insert_conforming_links(&mut tx, id, &results).await?;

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

    authorize_edit(&principal, &resource)?;
    if resource.state != "draft" {
        return Err(AppError::Conflict(format!(
            "resource {id} is already published and does not need to be released"
        )));
    }

    let linked_families: Vec<Uuid> = sqlx::query_scalar(
        "SELECT DISTINCT msv.schema_id FROM resource_metadata_schemas rms \
         JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
         WHERE rms.resource_id = $1",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let results = validate_against(&state, &linked_families, &resource.rdf_document).await?;
    if !query.force && results.iter().any(|(_, result)| !result.conforms) {
        tx.rollback().await?;
        let reports: Vec<SchemaValidationResult> = results.into_iter().map(|(_, r)| r).collect();
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(reports)).into_response());
    }

    sqlx::query("DELETE FROM resource_metadata_schemas WHERE resource_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    insert_conforming_links(&mut tx, id, &results).await?;

    sqlx::query("UPDATE resources SET state = 'published' WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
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

/// Replaces an existing resource's raw Turtle body. `schema_ids` absent means "re-check exactly
/// the schemas currently linked" (an edit shouldn't silently touch associations nobody asked
/// about); `schema_ids` present (even as an empty string) replaces the linked set outright — an
/// explicitly empty set is a normal, valid "this resource has no schema" state, not an error.
/// Without `force`, any schema that would stop conforming blocks the whole edit; with `force`,
/// the edit is saved and the broken link is simply dropped.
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

    authorize_edit(&principal, &existing)?;

    let schema_ids = match &query.schema_ids {
        Some(raw) => dedup(parse_schema_ids(raw)?),
        None => {
            sqlx::query_scalar(
                "SELECT DISTINCT msv.schema_id FROM resource_metadata_schemas rms \
                 JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
                 WHERE rms.resource_id = $1",
            )
            .bind(id)
            .fetch_all(&mut *tx)
            .await?
        }
    };

    let results = validate_against(&state, &schema_ids, &rdf_document).await?;
    if !query.force && results.iter().any(|(_, result)| !result.conforms) {
        tx.rollback().await?;
        let reports: Vec<SchemaValidationResult> = results.into_iter().map(|(_, r)| r).collect();
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(reports)).into_response());
    }

    let summary = resource_summary::derive(&rdf_document);
    sqlx::query(
        "UPDATE resources SET rdf_document = $1, title = $2, description = $3, types = $4, \
         search_text = $5, summary_derived = true, updated_at = now() WHERE id = $6",
    )
    .bind(&rdf_document)
    .bind(&summary.title)
    .bind(&summary.description)
    .bind(&summary.types)
    .bind(&summary.search_text)
    .bind(id)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM resource_metadata_schemas WHERE resource_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    insert_conforming_links(&mut tx, id, &results).await?;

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
    authorize_edit(&principal, &existing)?;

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
    sqlx::query(
        "DELETE FROM resource_metadata_schemas WHERE resource_id = $1 AND \
         metadata_schema_version_id IN \
         (SELECT id FROM metadata_schema_versions WHERE schema_id = $2)",
    )
    .bind(id)
    .bind(schema_id)
    .execute(&state.db)
    .await?;
    sqlx::query(
        "INSERT INTO resource_metadata_schemas (resource_id, metadata_schema_version_id) \
         VALUES ($1, $2)",
    )
    .bind(id)
    .bind(version_id)
    .execute(&state.db)
    .await?;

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
    authorize_edit(&principal, &existing)?;

    sqlx::query(
        "DELETE FROM resource_metadata_schemas WHERE resource_id = $1 AND \
         metadata_schema_version_id IN \
         (SELECT id FROM metadata_schema_versions WHERE schema_id = $2)",
    )
    .bind(id)
    .bind(schema_id)
    .execute(&state.db)
    .await?;

    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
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
}

/// Everything a list can be narrowed by; each present field further restricts the result.
#[derive(Default)]
struct ListFilter {
    schema_ids: Vec<Uuid>,
    text: Option<String>,
    resource_type: Option<String>,
    owner_subject: Option<String>,
}

/// Lists published resources, narrowed by any combination of schema, text, type and ownership.
/// A resource matching `schema_ids` is linked to any released version of one of those families.
#[utoipa::path(
    get,
    path = "/resources",
    operation_id = "list_resources",
    params(ListQuery),
    responses((status = StatusCode::OK, body = Vec<ResourceSummary>))
)]
pub async fn list(
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
    principal: Principal,
) -> Result<Json<Vec<ResourceSummary>>, AppError> {
    let text = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|term| !term.is_empty())
        .map(str::to_owned);
    let filter = ListFilter {
        schema_ids: requested_schema_ids(query.schema_ids.as_deref())?,
        text,
        resource_type: query.resource_type.filter(|iri| !iri.is_empty()),
        owner_subject: query.mine.then(|| principal.subject.clone()),
    };
    list_resources(&state, &filter).await
}

/// Lists every published resource currently linked to `schema_id` (any released version of that
/// family) — a filtered view over the same data as [`list`], kept as its own route since a
/// schema's own page links here directly.
#[utoipa::path(
    get,
    path = "/metadata-schemas/{schema_id}/resources",
    operation_id = "list_resources_for_schema",
    responses((status = StatusCode::OK, body = Vec<ResourceSummary>))
)]
pub async fn list_for_schema(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
) -> Result<Json<Vec<ResourceSummary>>, AppError> {
    let filter = ListFilter {
        schema_ids: vec![schema_id],
        ..ListFilter::default()
    };
    list_resources(&state, &filter).await
}

async fn list_resources(
    state: &AppState,
    filter: &ListFilter,
) -> Result<Json<Vec<ResourceSummary>>, AppError> {
    let mut query: QueryBuilder<Postgres> = QueryBuilder::new(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources r WHERE r.state = 'published'"
    ));
    if !filter.schema_ids.is_empty() {
        query.push(
            " AND EXISTS (SELECT 1 FROM resource_metadata_schemas rms \
             JOIN metadata_schema_versions msv ON msv.id = rms.metadata_schema_version_id \
             WHERE rms.resource_id = r.id AND msv.schema_id = ANY(",
        );
        query.push_bind(filter.schema_ids.clone());
        query.push("))");
    }
    if let Some(term) = &filter.text {
        query.push(" AND r.search_text ILIKE ");
        query.push_bind(resource_summary::like_pattern(term));
    }
    if let Some(resource_type) = &filter.resource_type {
        query.push(" AND ");
        query.push_bind(resource_type.clone());
        query.push(" = ANY(r.types)");
    }
    if let Some(owner) = &filter.owner_subject {
        query.push(" AND r.owner_subject = ");
        query.push_bind(owner.clone());
    }
    query.push(" ORDER BY r.updated_at DESC, r.id");

    let rows: Vec<ResourceRow> = query.build_query_as().fetch_all(&state.db).await?;

    let resource_ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let mut links = fetch_links(state, &resource_ids).await?;
    let summaries = rows
        .iter()
        .map(|row| {
            let mut summary = to_summary(row, links.remove(&row.id).unwrap_or_default());
            summary.match_snippet = filter.text.as_deref().and_then(|term| {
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
    Ok(Json(summaries))
}

/// One `rdf:type` and how many published resources have it as the type of their own node.
#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct ResourceTypeCount {
    iri: String,
    count: i64,
}

/// The resource types in use, most common first: what the catalogue's type filter offers.
#[utoipa::path(
    get,
    path = "/resources/types",
    operation_id = "list_resource_types",
    responses((status = StatusCode::OK, body = Vec<ResourceTypeCount>))
)]
pub async fn list_types(
    State(state): State<AppState>,
) -> Result<Json<Vec<ResourceTypeCount>>, AppError> {
    let types = sqlx::query_as(
        "SELECT resource_type AS iri, COUNT(*) AS count \
         FROM resources, unnest(types) AS resource_type \
         WHERE state = 'published' GROUP BY resource_type ORDER BY count DESC, resource_type",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(types))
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
        } = resource_summary::derive(rdf_document);
        sqlx::query(
            "UPDATE resources SET title = $1, description = $2, types = $3, search_text = $4, \
             summary_derived = true WHERE id = $5",
        )
        .bind(title)
        .bind(description)
        .bind(types)
        .bind(search_text)
        .bind(id)
        .execute(db)
        .await?;
    }
    Ok(pending.len())
}

#[utoipa::path(
    get,
    path = "/resources/{id}",
    operation_id = "get_resource",
    responses((status = StatusCode::OK, body = ResourceSummary, content_type = "application/json"))
)]
pub async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let row: ResourceRow = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources WHERE id = $1"
    )))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    let links = fetch_links_for_one(&state, id).await?;

    rdf_negotiation::negotiate(
        &headers,
        &row.rdf_document,
        || to_summary(&row, links),
        AppError::CorruptStoredResource,
    )
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{AuthzError, DateTime, Principal, ResourceRow, Utc, authorize_edit};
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
}
