//! Changing the products and projects: the routes behind the edit screen, and who may use them.
//!
//! Everyone signed in can read which products exist (`api::list_products`); only the people
//! who hold the role [`ROLE_PRODUCT_EDITOR`] can read their full settings or change them. The
//! check is made here on every route, not left to the client hiding a screen: a call made directly
//! by anyone else is answered `403` and nothing is read or written. What a change has to satisfy is in
//! `product_entry` and `product_store`; this module only decides who may ask and turns the
//! answers into HTTP.

use auth_core::Principal;
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};

use crate::{
    AppState,
    error::{ApiErrorBody, AppError, ProductProblems},
    product_changes::ProductChange,
    product_entry::ProductEntry,
    product_store::{ChangedBy, SaveError, Saved},
};

/// The role that may read the full settings of the products and projects and change them.
///
/// A role name is policy of whatever it protects, so it is named here, next to the routes it
/// guards, and not in the identity type: `Principal` only says which roles a person holds
/// (`role_grants`), and this module decides what holding this one allows.
pub const ROLE_PRODUCT_EDITOR: &str = "product-editor";

/// The entry a saved addition or replacement leaves, which every such change has.
fn entry_of(saved: &Saved) -> Result<ProductEntry, AppError> {
    saved.entry().ok_or_else(|| {
        tracing::error!("a saved change left no entry");
        AppError::ProductsNotSaved
    })
}

/// Whether the person may edit the products and projects: they hold [`ROLE_PRODUCT_EDITOR`].
#[must_use]
pub fn is_editor(principal: &Principal) -> bool {
    principal.has_role(ROLE_PRODUCT_EDITOR)
}

fn changed_by(principal: &Principal) -> ChangedBy<'_> {
    ChangedBy {
        account_id: &principal.subject,
        name: principal.display_name.as_deref(),
    }
}

fn require_editor(principal: &Principal) -> Result<(), AppError> {
    if is_editor(principal) {
        Ok(())
    } else {
        Err(AppError::NotAProductEditor)
    }
}

impl From<SaveError> for AppError {
    fn from(error: SaveError) -> Self {
        match error {
            SaveError::Invalid(problems) => Self::InvalidProduct(problems),
            SaveError::NotFound => Self::UnknownProduct,
            SaveError::LastOne => Self::InvalidRequest(
                "The last product or project cannot be removed: the server cannot run with an \
                 empty list."
                    .to_owned(),
            ),
            SaveError::NotWritten => Self::ProductsNotSaved,
        }
    }
}

/// What follows a saved change, done after it is stored and never failing the request: the text
/// built for a repository that is no longer in the list is dropped. (The record of who did what is
/// stored with the change itself, not here.)
async fn after_change(state: &AppState, saved: &Saved) {
    // A repository's text is stored under its key: one that was removed, or renamed (a new id is
    // a new key), is no longer read by anything.
    let kept: Vec<&str> = saved
        .after
        .iter()
        .flat_map(|product| product.repositories.iter().map(|repo| repo.key.as_str()))
        .collect();
    let gone: Vec<String> = saved
        .before
        .iter()
        .flat_map(|product| product.repositories.iter().map(|repo| repo.key.as_str()))
        .filter(|key| !kept.contains(key))
        .map(str::to_owned)
        .collect();
    state.context.forget(&gone).await;
}

/// `GET /api/catalog/changes`: the latest changes to the products and projects, newest first.
///
/// # Errors
///
/// 401 without a session, 403 for an account that may not edit, 500 when the record cannot be read.
#[utoipa::path(
    get,
    path = "/catalog/changes",
    operation_id = "list_catalog_changes",
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<ProductChange>),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
    )
)]
pub async fn list_catalog_changes(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Vec<ProductChange>>, AppError> {
    require_editor(&principal)?;
    state
        .products
        .recent_changes()
        .await
        .map(Json)
        .map_err(|error| {
            tracing::error!(%error, "the record of changes could not be read");
            AppError::ChangesNotRead
        })
}

/// `GET /api/catalog`: every project, then every product, with all their settings.
///
/// # Errors
///
/// 401 without a session, 403 for an account that may not edit.
#[utoipa::path(
    get,
    path = "/catalog",
    operation_id = "list_catalog",
    responses(
        (status = axum::http::StatusCode::OK, body = Vec<ProductEntry>),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
    )
)]
pub async fn list_catalog(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Vec<ProductEntry>>, AppError> {
    require_editor(&principal)?;
    Ok(Json(state.products.entries()))
}

/// `POST /api/catalog`: adds a product or project.
///
/// # Errors
///
/// 401 without a session, 403 for an account that may not edit, 422 with the inputs to fix when it
/// breaks a rule (nothing is stored then), 500 when the change cannot be stored.
#[utoipa::path(
    post,
    path = "/catalog",
    operation_id = "add_catalog_entry",
    request_body = ProductEntry,
    responses(
        (status = axum::http::StatusCode::CREATED, body = ProductEntry),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ProductProblems),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
    )
)]
pub async fn add_catalog_entry(
    State(state): State<AppState>,
    principal: Principal,
    Json(entry): Json<ProductEntry>,
) -> Result<(StatusCode, Json<ProductEntry>), AppError> {
    require_editor(&principal)?;
    let saved = state.products.add(entry, changed_by(&principal)).await?;
    after_change(&state, &saved).await;
    Ok((StatusCode::CREATED, Json(entry_of(&saved)?)))
}

/// `PUT /api/catalog/{id}`: replaces a product or project, which may be given another id.
///
/// # Errors
///
/// As `POST /api/catalog`, and 404 when there is no `id`.
#[utoipa::path(
    put,
    path = "/catalog/{id}",
    operation_id = "replace_catalog_entry",
    params(("id" = String, Path, description = "The id the product or project has now")),
    request_body = ProductEntry,
    responses(
        (status = axum::http::StatusCode::OK, body = ProductEntry),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ProductProblems),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
    )
)]
pub async fn replace_catalog_entry(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<String>,
    Json(entry): Json<ProductEntry>,
) -> Result<Json<ProductEntry>, AppError> {
    require_editor(&principal)?;
    let saved = state
        .products
        .replace(&id, entry, changed_by(&principal))
        .await?;
    after_change(&state, &saved).await;
    Ok(Json(entry_of(&saved)?))
}

/// `DELETE /api/catalog/{id}`: removes a product or project. Tickets already created in Jira are
/// not affected; conversations stored in people's browsers for it stop opening.
///
/// # Errors
///
/// 401 without a session, 403 for an account that may not edit, 404 when there is no `id`, 422
/// when it is the only one left, 500 when the change cannot be stored.
#[utoipa::path(
    delete,
    path = "/catalog/{id}",
    operation_id = "remove_catalog_entry",
    params(("id" = String, Path, description = "The id of the product or project to remove")),
    responses(
        (status = axum::http::StatusCode::NO_CONTENT),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
    )
)]
pub async fn remove_catalog_entry(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    require_editor(&principal)?;
    let saved = state.products.remove(&id, changed_by(&principal)).await?;
    after_change(&state, &saved).await;
    Ok(StatusCode::NO_CONTENT)
}
