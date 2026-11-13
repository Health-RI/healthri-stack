use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa::ToSchema;

use crate::AppState;

/// The value of [`HealthStatus`]'s `status` field.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Ok,
    Degraded,
}

/// `GET /health`'s response shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct HealthStatus {
    status: Status,
}

#[utoipa::path(
    get,
    path = "/health",
    operation_id = "health",
    security(()),
    responses((status = axum::http::StatusCode::OK, body = HealthStatus))
)]
pub async fn get(State(state): State<AppState>) -> Json<HealthStatus> {
    let db_ok = sqlx::query("SELECT 1").execute(&state.db).await.is_ok();
    Json(HealthStatus {
        status: if db_ok { Status::Ok } else { Status::Degraded },
    })
}
