//! The portal's public, read-only content endpoints. Nothing here needs a login: the portal is a
//! public site, and `/me` (see `lib.rs`) is the only authenticated route.

use std::sync::Arc;

use axum::Json;
use axum::extract::{Path, Query, State};
use serde::Deserialize;
use utoipa::IntoParams;

use crate::AppState;
use crate::error::AppError;
use crate::model::{Language, Page, ServiceOverview, Site};

/// `GET /api/site/{lang}` — the header, footer and interface strings of one language.
///
/// # Errors
///
/// Returns not-found only if the store lacks the language, which it can't after a successful load.
#[utoipa::path(
    get,
    path = "/site/{lang}",
    operation_id = "get_site",
    params(("lang" = Language, Path, description = "Content language")),
    responses(
        (status = axum::http::StatusCode::OK, body = Site),
        (status = axum::http::StatusCode::NOT_FOUND, body = crate::error::ApiErrorBody)
    )
)]
pub async fn get_site(
    State(state): State<AppState>,
    Path(lang): Path<Language>,
) -> Result<Json<Arc<Site>>, AppError> {
    state.content.site(lang).map(Json).ok_or(AppError::NotFound)
}

/// `GET /api/services/{lang}` — every service and the facets to filter them by.
///
/// # Errors
///
/// Returns not-found only if the store lacks the language, which it can't after a successful load.
#[utoipa::path(
    get,
    path = "/services/{lang}",
    operation_id = "get_service_overview",
    params(("lang" = Language, Path, description = "Content language")),
    responses(
        (status = axum::http::StatusCode::OK, body = ServiceOverview),
        (status = axum::http::StatusCode::NOT_FOUND, body = crate::error::ApiErrorBody)
    )
)]
pub async fn get_service_overview(
    State(state): State<AppState>,
    Path(lang): Path<Language>,
) -> Result<Json<Arc<ServiceOverview>>, AppError> {
    state
        .content
        .services(lang)
        .map(Json)
        .ok_or(AppError::NotFound)
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct PageQuery {
    /// Content language.
    pub lang: Language,
    /// The page's portal path including any language prefix, e.g. `/en/services/fair-essentials`.
    pub path: String,
}

/// `GET /api/pages?lang=…&path=…` — one page.
///
/// The page is addressed by query parameters rather than a path because a portal path has any
/// number of segments and a language prefix of its own.
///
/// # Errors
///
/// Returns not-found if no page in that language has that path.
#[utoipa::path(
    get,
    path = "/pages",
    operation_id = "get_page",
    params(PageQuery),
    responses(
        (status = axum::http::StatusCode::OK, body = Page),
        (status = axum::http::StatusCode::NOT_FOUND, body = crate::error::ApiErrorBody)
    )
)]
pub async fn get_page(
    State(state): State<AppState>,
    Query(query): Query<PageQuery>,
) -> Result<Json<Arc<Page>>, AppError> {
    state
        .content
        .page(query.lang, &query.path)
        .map(Json)
        .ok_or(AppError::NotFound)
}

/// `GET /api/not-found/{lang}` — the page to show for a path no page exists at.
///
/// A missing page answers 404 with a plain error body; this is the content to display for it.
///
/// # Errors
///
/// Returns not-found only if the store lacks the language, which it can't after a successful load.
#[utoipa::path(
    get,
    path = "/not-found/{lang}",
    operation_id = "get_not_found_page",
    params(("lang" = Language, Path, description = "Content language")),
    responses(
        (status = axum::http::StatusCode::OK, body = Page),
        (status = axum::http::StatusCode::NOT_FOUND, body = crate::error::ApiErrorBody)
    )
)]
pub async fn get_not_found_page(
    State(state): State<AppState>,
    Path(lang): Path<Language>,
) -> Result<Json<Arc<Page>>, AppError> {
    state
        .content
        .not_found(lang)
        .map(Json)
        .ok_or(AppError::NotFound)
}
