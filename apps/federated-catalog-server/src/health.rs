//! Health checks for connected sources: whether each answers a trivial query, and when that was
//! last looked at.
//!
//! A check is run on request by an admin rather than on a timer: the result is a convenience for
//! whoever manages the sources, while a search already reports how every source fared when it ran
//! (see [`crate::federation::SourceStatus`]), so a background loop would add configuration and
//! outbound traffic for little.

use axum::Json;
use axum::extract::{Path, State};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::federation::SourceStatus;
use crate::sources::{self, MetadataPointSource};

/// The outcome of a source's last health check.
#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type, Serialize, Deserialize, ToSchema)]
#[sqlx(type_name = "TEXT", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum SourceHealth {
    /// The source answered the check.
    Healthy,
    /// The source didn't answer within the per-source timeout.
    TimedOut,
    /// The source was unreachable, or answered with an error.
    Failed,
}

impl From<SourceStatus> for SourceHealth {
    fn from(status: SourceStatus) -> Self {
        match status {
            SourceStatus::Answered => Self::Healthy,
            SourceStatus::TimedOut => Self::TimedOut,
            // A check always queries the source itself, so it is never skipped for a loop.
            SourceStatus::Failed | SourceStatus::SkippedLoop => Self::Failed,
        }
    }
}

/// Checks the given sources and stores each result.
async fn check_and_record(
    state: &AppState,
    sources: &[MetadataPointSource],
) -> Result<(), AppError> {
    let results = state
        .federation
        .probe(sources, &state.public_base_url)
        .await;
    for (id, status) in results {
        sqlx::query(
            "UPDATE metadata_point_sources SET last_health_check_at = now(), last_health_status = $1 \
             WHERE id = $2",
        )
        .bind(SourceHealth::from(status))
        .bind(id)
        .execute(&state.db)
        .await?;
    }
    Ok(())
}

/// `POST /api/sources/{id}/health-check` — checks one source and returns it with its new status.
///
/// # Errors
///
/// Returns an error if the caller isn't an admin, the source doesn't exist, or the database
/// fails.
#[utoipa::path(
    post,
    path = "/sources/{id}/health-check",
    operation_id = "check_source_health",
    responses((status = axum::http::StatusCode::OK, body = MetadataPointSource))
)]
pub async fn check_one(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    principal: auth_core::Principal,
) -> Result<Json<MetadataPointSource>, AppError> {
    sources::require_admin(&principal)?;
    let source = sources::get(&state.db, id).await?;
    check_and_record(&state, &[source]).await?;
    Ok(Json(sources::get(&state.db, id).await?))
}

/// `POST /api/sources/health-check` — checks every source, active or not, and returns them all
/// with their new statuses.
///
/// # Errors
///
/// Returns an error if the caller isn't an admin or the database fails.
#[utoipa::path(
    post,
    path = "/sources/health-check",
    operation_id = "check_all_sources_health",
    responses((status = axum::http::StatusCode::OK, body = Vec<MetadataPointSource>))
)]
pub async fn check_all(
    State(state): State<AppState>,
    principal: auth_core::Principal,
) -> Result<Json<Vec<MetadataPointSource>>, AppError> {
    sources::require_admin(&principal)?;
    let all = sources::list_all(&state.db).await?;
    check_and_record(&state, &all).await?;
    Ok(Json(sources::list_all(&state.db).await?))
}
