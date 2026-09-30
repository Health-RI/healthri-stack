use auth_core::Principal;
use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;

/// `GET /api/me`'s response shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct Me {
    sub: String,
    preferred_username: Option<String>,
    email: Option<String>,
    roles: Vec<String>,
}

#[utoipa::path(
    get,
    path = "/me",
    operation_id = "me",
    responses((status = axum::http::StatusCode::OK, body = Me))
)]
pub async fn get(principal: Principal) -> Json<Me> {
    let mut roles: Vec<String> = principal.roles.into_iter().collect();
    roles.sort_unstable();
    Json(Me {
        sub: principal.subject,
        preferred_username: principal.display_name,
        email: principal.email,
        roles,
    })
}
