//! Admin-managed registry of the Metadata Points (or other `federated-catalog-server` instances) this
//! catalog federates queries to.
//!
//! The only durable state this service owns — no dataset data is ever stored here, only source
//! endpoints to query live.

use auth_core::{AuthzError, Principal};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::{Json, response::IntoResponse, response::Response};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::health::SourceHealth;

/// What a source is, which decides what sits behind its SPARQL endpoint.
#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type, Serialize, Deserialize, ToSchema)]
#[sqlx(type_name = "TEXT", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum SourceKind {
    /// A Metadata Point, which answers the query from its own published resources.
    MetadataPoint,
    /// Another federated catalog, which fans the query out to its own sources.
    FederatedCatalog,
}

#[derive(Debug, Clone, sqlx::FromRow, Serialize, ToSchema)]
pub struct MetadataPointSource {
    pub id: Uuid,
    pub label: String,
    pub kind: SourceKind,
    pub base_url: String,
    pub endpoint_url: String,
    pub active: bool,
    pub last_health_check_at: Option<DateTime<Utc>>,
    pub last_health_status: Option<SourceHealth>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

const SOURCE_COLUMNS: &str = "id, label, kind, base_url, endpoint_url, active, \
     last_health_check_at, last_health_status, created_at, updated_at";

#[derive(Debug, Deserialize, ToSchema)]
pub struct SourcePayload {
    label: String,
    kind: SourceKind,
    base_url: String,
    endpoint_url: String,
    #[serde(default = "default_active")]
    active: bool,
}

const fn default_active() -> bool {
    true
}

/// This service's own name for its privileged role — not `auth-core`'s concern (see that
/// crate's module doc): a role name is business policy specific to this service, not part of
/// the identity-provider-agnostic `Principal` contract. `metadata-point-server` defines its
/// own copy rather than sharing this one, since the two services could diverge on role names
/// later.
const ROLE_ADMIN: &str = "admin";

pub(crate) fn require_admin(principal: &Principal) -> Result<(), AuthzError> {
    if principal.has_role(ROLE_ADMIN) {
        Ok(())
    } else {
        Err(AuthzError::Forbidden)
    }
}

/// Rejects a source whose URLs aren't well-formed `http(s)` URLs, or whose origin matches this
/// instance's own `PUBLIC_BASE_URL` — the trivial self-registration mistake, caught here rather
/// than only surfacing later as a runtime federation cycle.
fn validate_source_urls(
    base_url: &str,
    endpoint_url: &str,
    public_base_url: &str,
) -> Result<(), AppError> {
    let base = Url::parse(base_url)
        .map_err(|error| AppError::InvalidRequest(format!("invalid base_url: {error}")))?;
    let sparql = Url::parse(endpoint_url)
        .map_err(|error| AppError::InvalidRequest(format!("invalid endpoint_url: {error}")))?;
    for url in [&base, &sparql] {
        if !matches!(url.scheme(), "http" | "https") {
            return Err(AppError::InvalidRequest(
                "source URLs must be http or https".to_owned(),
            ));
        }
    }

    let public = Url::parse(public_base_url).map_err(|error| {
        AppError::InvalidRequest(format!("invalid PUBLIC_BASE_URL config: {error}"))
    })?;
    if base.origin() == public.origin() {
        return Err(AppError::InvalidRequest(
            "a source cannot be this instance's own PUBLIC_BASE_URL (self-registration)".to_owned(),
        ));
    }
    Ok(())
}

/// # Errors
///
/// Returns [`AppError::Forbidden`] if the caller isn't an admin, [`AppError::InvalidRequest`] if
/// the source's URLs are malformed or self-referential, or [`AppError::Database`] on failure.
#[utoipa::path(
    post,
    path = "/sources",
    operation_id = "create_source",
    request_body = SourcePayload,
    responses((status = StatusCode::CREATED, body = MetadataPointSource))
)]
pub async fn create(
    State(state): State<AppState>,
    principal: Principal,
    Json(payload): Json<SourcePayload>,
) -> Result<Response, AppError> {
    require_admin(&principal)?;
    validate_source_urls(
        &payload.base_url,
        &payload.endpoint_url,
        &state.public_base_url,
    )?;

    let row: MetadataPointSource = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "INSERT INTO metadata_point_sources (label, kind, base_url, endpoint_url, active) \
         VALUES ($1, $2, $3, $4, $5) RETURNING {SOURCE_COLUMNS}"
    )))
    .bind(&payload.label)
    .bind(payload.kind)
    .bind(&payload.base_url)
    .bind(&payload.endpoint_url)
    .bind(payload.active)
    .fetch_one(&state.db)
    .await
    .map_err(AppError::from_source_write)?;

    Ok((StatusCode::CREATED, Json(row)).into_response())
}

/// # Errors
///
/// Returns [`AppError::Forbidden`] if the caller isn't an admin, or [`AppError::Database`] on
/// failure.
#[utoipa::path(
    get,
    path = "/sources",
    operation_id = "list_sources",
    responses((status = StatusCode::OK, body = Vec<MetadataPointSource>))
)]
pub async fn list(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Vec<MetadataPointSource>>, AppError> {
    require_admin(&principal)?;
    Ok(Json(list_all(&state.db).await?))
}

/// # Errors
///
/// Returns [`AppError::Forbidden`] if the caller isn't an admin, [`AppError::InvalidRequest`] if
/// the source's URLs are malformed or self-referential, [`AppError::NotFound`] if `id` doesn't
/// exist, or [`AppError::Database`] on failure.
#[utoipa::path(
    put,
    path = "/sources/{id}",
    operation_id = "update_source",
    request_body = SourcePayload,
    responses((status = StatusCode::NO_CONTENT))
)]
pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    principal: Principal,
    Json(payload): Json<SourcePayload>,
) -> Result<StatusCode, AppError> {
    require_admin(&principal)?;
    validate_source_urls(
        &payload.base_url,
        &payload.endpoint_url,
        &state.public_base_url,
    )?;

    let result = sqlx::query(
        "UPDATE metadata_point_sources SET label = $1, kind = $2, base_url = $3, endpoint_url = $4, \
         active = $5, updated_at = now() WHERE id = $6",
    )
    .bind(&payload.label)
    .bind(payload.kind)
    .bind(&payload.base_url)
    .bind(&payload.endpoint_url)
    .bind(payload.active)
    .bind(id)
    .execute(&state.db)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

/// # Errors
///
/// Returns [`AppError::Forbidden`] if the caller isn't an admin, [`AppError::NotFound`] if `id`
/// doesn't exist, or [`AppError::Database`] on failure.
#[utoipa::path(
    delete,
    path = "/sources/{id}",
    operation_id = "delete_source",
    responses((status = StatusCode::NO_CONTENT))
)]
pub async fn delete(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    principal: Principal,
) -> Result<StatusCode, AppError> {
    require_admin(&principal)?;
    let result = sqlx::query("DELETE FROM metadata_point_sources WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Every registered source, active or not.
///
/// # Errors
///
/// Returns an error if the query fails.
pub async fn list_all(db: &sqlx::PgPool) -> Result<Vec<MetadataPointSource>, sqlx::Error> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {SOURCE_COLUMNS} FROM metadata_point_sources ORDER BY label"
    )))
    .fetch_all(db)
    .await
}

/// One source by id.
///
/// # Errors
///
/// Returns [`AppError::NotFound`] if there is no such source, or a database error.
pub async fn get(db: &sqlx::PgPool, id: Uuid) -> Result<MetadataPointSource, AppError> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {SOURCE_COLUMNS} FROM metadata_point_sources WHERE id = $1"
    )))
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(AppError::NotFound)
}

/// The active sources a federated query should be fanned out to. Kept as a free function (not an
/// `AppState` method) so `federation.rs` and `catalog.rs` can both call it without either owning
/// the other.
///
/// # Errors
///
/// Returns an error if the underlying query fails.
pub async fn list_active(db: &sqlx::PgPool) -> Result<Vec<MetadataPointSource>, sqlx::Error> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {SOURCE_COLUMNS} FROM metadata_point_sources WHERE active = true ORDER BY label"
    )))
    .fetch_all(db)
    .await
}

#[cfg(test)]
mod tests {
    use super::validate_source_urls;
    use crate::error::AppError;

    #[test]
    fn accepts_a_distinct_https_source() {
        assert!(
            validate_source_urls(
                "https://node.example/",
                "https://node.example/api/search/sparql",
                "https://catalog.example/",
            )
            .is_ok()
        );
    }

    #[test]
    fn rejects_a_source_matching_this_instances_own_origin() {
        let result = validate_source_urls(
            "https://catalog.example/",
            "https://catalog.example/api/search/sparql",
            "https://catalog.example",
        );
        assert!(matches!(result, Err(AppError::InvalidRequest(_))));
    }

    #[test]
    fn rejects_a_non_http_scheme() {
        let result = validate_source_urls(
            "ftp://node.example/",
            "https://node.example/api/search/sparql",
            "https://catalog.example/",
        );
        assert!(matches!(result, Err(AppError::InvalidRequest(_))));
    }

    #[test]
    fn rejects_an_unparsable_url() {
        let result = validate_source_urls(
            "not a url",
            "https://node.example/api/search/sparql",
            "https://catalog.example/",
        );
        assert!(matches!(result, Err(AppError::InvalidRequest(_))));
    }
}
