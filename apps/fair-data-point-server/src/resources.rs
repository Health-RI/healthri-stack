use auth_core::{AuthzError, Principal};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use serde::Serialize;
use shacl_validation::ShaclValidator;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::dto::CreatedId;
use crate::error::AppError;
use crate::rdf_index;
use crate::schema_composition;
use dcat::rdf_response;

#[derive(sqlx::FromRow)]
struct ResourceRow {
    id: Uuid,
    metadata_schema_id: Uuid,
    metadata_schema_version_id: Uuid,
    owner_subject: String,
    rdf_document: String,
    state: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ResourceSummary {
    id: Uuid,
    metadata_schema_version_id: Uuid,
    owner_subject: String,
    state: String,
    created_at: DateTime<Utc>,
}

impl From<&ResourceRow> for ResourceSummary {
    fn from(row: &ResourceRow) -> Self {
        Self {
            id: row.id,
            metadata_schema_version_id: row.metadata_schema_version_id,
            owner_subject: row.owner_subject.clone(),
            state: row.state.clone(),
            created_at: row.created_at,
        }
    }
}

const RESOURCE_COLUMNS: &str = "id, metadata_schema_id, metadata_schema_version_id, \
     owner_subject, rdf_document, state, created_at";

/// This service's own name for its privileged role — not `auth-core`'s concern (see that
/// crate's module doc): a role name is business policy specific to this service, not part of
/// the identity-provider-agnostic `Principal` contract. `catalog-server` defines its own copy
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

/// Builds the validator a submission to `schema_id` is checked against right now (see
/// [`schema_composition::resolve_validation_shacl`]), alongside the version id that validation
/// pins to. Shared by `submit`, `update`, and `validate` so the three don't each re-derive the
/// same effective shapes their own way.
async fn build_validator(
    state: &AppState,
    schema_id: Uuid,
) -> Result<(Uuid, ShaclValidator), AppError> {
    let (version_id, shacl_document) =
        schema_composition::resolve_validation_shacl(state, schema_id).await?;
    let validator =
        ShaclValidator::from_turtle(&shacl_document).map_err(AppError::CorruptStoredSchema)?;
    Ok((version_id, validator))
}

#[utoipa::path(
    post,
    path = "/metadata-schemas/{schema_id}/resources",
    operation_id = "submit_resource",
    request_body(content = String, content_type = "text/turtle"),
    responses(
        (status = StatusCode::CREATED, body = CreatedId),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = shacl_validation::ValidationReport),
    )
)]
pub async fn submit(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    principal: Principal,
    rdf_document: String,
) -> Result<Response, AppError> {
    let (version_id, validator) = build_validator(&state, schema_id).await?;
    let report = validator
        .validate_turtle(&rdf_document)
        .map_err(AppError::InvalidInput)?;

    if !report.conforms {
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(report)).into_response());
    }

    let mut tx = state.db.begin().await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO resources (metadata_schema_id, metadata_schema_version_id, rdf_document, \
         owner_subject, state) VALUES ($1, $2, $3, $4, 'published') RETURNING id",
    )
    .bind(schema_id)
    .bind(version_id)
    .bind(&rdf_document)
    .bind(&principal.subject)
    .fetch_one(&mut *tx)
    .await?;

    let graph_iri = rdf_index::resource_graph_iri(id);
    if let Err(error) = state.triple_store.load_turtle(&graph_iri, &rdf_document) {
        // Postgres is the source of truth; the store is a derived index. Rolling back the
        // transaction (rather than committing then compensating) means nothing is ever visible
        // to other connections in the first place if indexing fails.
        tx.rollback().await?;
        return Err(AppError::TripleStore(error));
    }
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(CreatedId { id })).into_response())
}

/// Creates a draft resource against the given schema without making it visible in the public
/// resource list yet. The draft still undergoes the same SHACL validation as a published submit,
/// but it isn't indexed or included in list/search results until it is explicitly released.
#[utoipa::path(
    post,
    path = "/metadata-schemas/{schema_id}/resources/draft",
    operation_id = "create_resource_draft",
    request_body(content = String, content_type = "text/turtle"),
    responses(
        (status = StatusCode::CREATED, body = CreatedId),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = shacl_validation::ValidationReport),
    )
)]
pub async fn create_draft(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    principal: Principal,
    rdf_document: String,
) -> Result<Response, AppError> {
    let (_version_id, validator) = build_validator(&state, schema_id).await?;
    let report = validator
        .validate_turtle(&rdf_document)
        .map_err(AppError::InvalidInput)?;

    if !report.conforms {
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(report)).into_response());
    }

    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO resources (metadata_schema_id, metadata_schema_version_id, rdf_document, \
         owner_subject, state) VALUES ($1, $2, $3, $4, 'draft') RETURNING id",
    )
    .bind(schema_id)
    .bind(_version_id)
    .bind(&rdf_document)
    .bind(&principal.subject)
    .fetch_one(&state.db)
    .await?;

    Ok((StatusCode::CREATED, Json(CreatedId { id })).into_response())
}

/// Publishes a draft resource so it is indexed and included in normal list/search results.
/// A draft still has to pass the same SHACL validation again before it can become visible.
#[utoipa::path(
    post,
    path = "/resources/{id}/publish",
    operation_id = "publish_resource_draft",
    responses(
        (status = StatusCode::NO_CONTENT),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = shacl_validation::ValidationReport),
    )
)]
pub async fn publish(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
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

    let (version_id, validator) = build_validator(&state, resource.metadata_schema_id).await?;
    let report = validator
        .validate_turtle(&resource.rdf_document)
        .map_err(AppError::InvalidInput)?;

    if !report.conforms {
        tx.rollback().await?;
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(report)).into_response());
    }

    sqlx::query(
        "UPDATE resources SET state = 'published', metadata_schema_version_id = $2 WHERE id = $1",
    )
    .bind(id)
    .bind(version_id)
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

/// A dry run of `submit`'s own SHACL check, with no side effect either way: nothing is
/// persisted or indexed regardless of whether `rdf_document` conforms. Always `200 OK` (unlike
/// `submit`/`update`'s `422`) — a non-conforming document isn't this request *failing*, it's the
/// check succeeding at telling the caller that. Lets `resource-editor`'s generated form validate
/// as the user fills it in, instead of only finding out on the real submit.
#[utoipa::path(
    post,
    path = "/metadata-schemas/{schema_id}/resources/validate",
    operation_id = "validate_resource",
    request_body(content = String, content_type = "text/turtle"),
    responses((status = StatusCode::OK, body = shacl_validation::ValidationReport))
)]
pub async fn validate(
    State(state): State<AppState>,
    Path(schema_id): Path<Uuid>,
    rdf_document: String,
) -> Result<Json<shacl_validation::ValidationReport>, AppError> {
    let (_version_id, validator) = build_validator(&state, schema_id).await?;
    let report = validator
        .validate_turtle(&rdf_document)
        .map_err(AppError::InvalidInput)?;
    Ok(Json(report))
}

#[utoipa::path(
    put,
    path = "/resources/{id}",
    operation_id = "update_resource",
    request_body(content = String, content_type = "text/turtle"),
    responses(
        (status = StatusCode::NO_CONTENT),
        (status = StatusCode::UNPROCESSABLE_ENTITY, body = shacl_validation::ValidationReport),
    )
)]
pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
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

    let (version_id, validator) = build_validator(&state, existing.metadata_schema_id).await?;
    let report = validator
        .validate_turtle(&rdf_document)
        .map_err(AppError::InvalidInput)?;

    if !report.conforms {
        tx.rollback().await?;
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(report)).into_response());
    }

    sqlx::query(
        "UPDATE resources SET rdf_document = $1, metadata_schema_version_id = $2 WHERE id = $3",
    )
    .bind(&rdf_document)
    .bind(version_id)
    .bind(id)
    .execute(&mut *tx)
    .await?;

    let graph_iri = rdf_index::resource_graph_iri(id);
    if let Err(error) = state.triple_store.load_turtle(&graph_iri, &rdf_document) {
        // Abandon the transaction instead of restoring the old document by hand: the row is
        // still locked (FOR UPDATE) for the whole transaction, so there's no concurrent writer
        // to clobber, and letting Postgres revert atomically is simpler than reasoning about a
        // manual compensating write.
        tx.rollback().await?;
        return Err(AppError::TripleStore(error));
    }
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT.into_response())
}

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
    let rows: Vec<ResourceRow> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {RESOURCE_COLUMNS} FROM resources \
         WHERE metadata_schema_id = $1 AND state = 'published' \
         ORDER BY created_at"
    )))
    .bind(schema_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows.iter().map(ResourceSummary::from).collect()))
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

    rdf_response::negotiate(
        &headers,
        &row.rdf_document,
        || ResourceSummary::from(&row),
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
            metadata_schema_id: uuid::Uuid::nil(),
            metadata_schema_version_id: uuid::Uuid::nil(),
            owner_subject: owner_subject.to_owned(),
            rdf_document: String::new(),
            state: "published".to_owned(),
            created_at: DateTime::<Utc>::MIN_UTC,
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
