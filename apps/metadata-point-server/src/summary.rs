//! `GET /api/summary`: how much this FAIR Data Point holds, for its front page.
//!
//! Public, like [`crate::about`], because it is aggregate counts only: it names no record, owner
//! or draft. The counts are of published resources and of schemas with a released version, which
//! is exactly what the public SPARQL endpoint can already reveal.

use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa::ToSchema;

use crate::AppState;
use crate::error::{ApiErrorBody, AppError};
use crate::resources::{ResourceTypeCount, published_type_counts};

/// How many resource types the summary names: the most common ones, so the answer stays small
/// however many types are in use. The catalogue's own type filter lists them all.
const MOST_COMMON_TYPES: i64 = 12;

/// What this FAIR Data Point holds.
#[derive(Debug, Serialize, ToSchema)]
pub struct Summary {
    /// The most common resource types in use and how many published resources have each, most
    /// common first. A bounded list (at most a dozen), so it is not paged.
    resource_types: Vec<ResourceTypeCount>,
    /// How many metadata schemas have a released version.
    schema_count: i64,
}

/// Answers with the counts a front page shows. No sign-in is needed.
#[utoipa::path(
    get,
    path = "/summary",
    operation_id = "summary",
    security(()),
    responses(
        (status = 200, description = "What this FAIR Data Point holds", body = Summary),
        (status = 500, description = "The counts could not be read", body = ApiErrorBody),
    )
)]
pub async fn get(State(state): State<AppState>) -> Result<Json<Summary>, AppError> {
    let resource_types = published_type_counts(&state.db, Some(MOST_COMMON_TYPES)).await?;
    let schema_count = sqlx::query_scalar(
        "SELECT COUNT(*) FROM metadata_schemas ms \
         JOIN metadata_schema_versions msv ON msv.schema_id = ms.id AND msv.latest",
    )
    .fetch_one(&state.db)
    .await?;
    Ok(Json(Summary {
        resource_types,
        schema_count,
    }))
}
