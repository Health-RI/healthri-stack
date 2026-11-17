//! `GET /health`: whether the service is up and can reach its database. The only HTTP endpoint;
//! the sync itself needs no inbound traffic.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde::Serialize;
use sqlx::PgPool;

/// The value of [`HealthStatus`]'s `status` field.
#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Ok,
    Degraded,
}

/// `GET /health`'s response body.
#[derive(Debug, Serialize)]
pub struct HealthStatus {
    pub status: Status,
}

/// The router serving `/health`.
pub fn router(db: PgPool) -> Router {
    Router::new().route("/health", get(health)).with_state(db)
}

async fn health(State(db): State<PgPool>) -> (StatusCode, Json<HealthStatus>) {
    match sqlx::query("SELECT 1").execute(&db).await {
        Ok(_) => (StatusCode::OK, Json(HealthStatus { status: Status::Ok })),
        Err(error) => {
            tracing::warn!(%error, "health check: database unreachable");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(HealthStatus {
                    status: Status::Degraded,
                }),
            )
        }
    }
}
