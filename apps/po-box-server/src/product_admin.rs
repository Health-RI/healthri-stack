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
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
};
use serde::Deserialize;
use utoipa::IntoParams;

use crate::{
    AppState,
    error::{ApiErrorBody, AppError, ProductProblems},
    product_changes::{ChangesPage, DEFAULT_CHANGES_PAGE_SIZE, MAX_CHANGES_PAGE_SIZE},
    product_entry::{ProductEntry, StoredEntry},
    product_store::{ChangedBy, SaveError, Saved},
};

/// The role that may read the full settings of the products and projects and change them.
///
/// A role name is policy of whatever it protects, so it is named here, next to the routes it
/// guards, and not in the identity type: `Principal` only says which roles a person holds
/// (`role_grants`), and this module decides what holding this one allows.
pub const ROLE_PRODUCT_EDITOR: &str = "product-editor";

/// The entry a saved addition or replacement leaves, which every such change has.
fn entry_of(saved: &Saved) -> Result<StoredEntry, AppError> {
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
            SaveError::Stale => Self::ProductChangedMeanwhile,
            SaveError::NotWritten => Self::ProductsNotSaved,
        }
    }
}

/// Runs `work` to its end although whoever waits for it is dropped meanwhile. A request is dropped
/// when its client goes away, at its next `await`; a spawned task is not.
async fn to_the_end(work: impl Future<Output = ()> + Send + 'static) {
    if let Err(error) = tokio::spawn(work).await {
        tracing::error!(%error, "what follows a change to the products did not run to its end");
    }
}

/// [`after_change`], done to its end even if the client goes away once the change is stored: the
/// change is already in the database, and a stale text left behind would be served under a
/// repository's new name.
async fn follow_up(state: &AppState, saved: &Saved) {
    let (state, saved) = (state.clone(), saved.clone());
    to_the_end(async move { after_change(&state, &saved).await }).await;
}

/// What follows a saved change, done after it is stored and never failing the request: the text
/// built for a repository that is no longer in the list is dropped. (The record of who did what is
/// stored with the change itself, not here.)
async fn after_change(state: &AppState, saved: &Saved) {
    // A repository's text is stored under its key: one that was removed, or renamed (a new id is
    // a new key), is no longer read by anything. One that now names another GitHub repository
    // keeps its key but not its text: if the new repository could not be read, the old one's text
    // would otherwise go on being served under the new name.
    let kept: Vec<(&str, &str)> = saved
        .after()
        .iter()
        .flat_map(|product| product.repositories.iter())
        .map(|repo| (repo.key.as_str(), repo.source.repo.as_str()))
        .collect();
    let gone: Vec<String> = saved
        .before()
        .iter()
        .flat_map(|product| product.repositories.iter())
        .filter(|repo| {
            !kept.iter().any(|(key, name)| {
                *key == repo.key && name.eq_ignore_ascii_case(repo.source.repo.as_str())
            })
        })
        .map(|repo| repo.key.clone())
        .collect();
    state.context.forget(&gone).await;
}

/// The revision a change starts from: the `If-Match` header, which is the `revision` of the entry
/// the person was looking at ([`StoredEntry`]). It may be written in quotes, as HTTP does.
fn revision_from(headers: &HeaderMap) -> Result<String, AppError> {
    headers
        .get(header::IF_MATCH)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.trim().trim_matches('"').to_owned())
        .filter(|value| !value.is_empty())
        .ok_or(AppError::RevisionRequired)
}

/// The query of `GET /api/catalog/changes`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ChangesQuery {
    /// The page to return, counting from 1. Absent means the first.
    page: Option<u32>,
    /// How many changes a page holds, at most 100. Absent means 20.
    page_size: Option<u32>,
}

/// `GET /api/catalog/changes`: a page of the changes to the products and projects, newest first,
/// with how many there are in all.
///
/// # Errors
///
/// 401 without a session, 403 for an account that may not edit, 422 for a `page` or `page_size`
/// out of range, 500 when the record cannot be read.
#[utoipa::path(
    get,
    path = "/catalog/changes",
    operation_id = "list_catalog_changes",
    params(ChangesQuery),
    responses(
        (status = axum::http::StatusCode::OK, body = ChangesPage),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
    )
)]
pub async fn list_catalog_changes(
    State(state): State<AppState>,
    principal: Principal,
    Query(query): Query<ChangesQuery>,
) -> Result<Json<ChangesPage>, AppError> {
    require_editor(&principal)?;
    let page = query.page.unwrap_or(1);
    let page_size = query.page_size.unwrap_or(DEFAULT_CHANGES_PAGE_SIZE);
    if page == 0 {
        return Err(AppError::InvalidRequest("page starts at 1".to_owned()));
    }
    if page_size == 0 || page_size > MAX_CHANGES_PAGE_SIZE {
        return Err(AppError::InvalidRequest(format!(
            "page_size must be between 1 and {MAX_CHANGES_PAGE_SIZE}"
        )));
    }
    state
        .products
        .changes(page, page_size)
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
        (status = axum::http::StatusCode::OK, body = Vec<StoredEntry>),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
    )
)]
pub async fn list_catalog(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Vec<StoredEntry>>, AppError> {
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
        (status = axum::http::StatusCode::CREATED, body = StoredEntry),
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
) -> Result<(StatusCode, Json<StoredEntry>), AppError> {
    require_editor(&principal)?;
    let saved = state.products.add(entry, changed_by(&principal)).await?;
    follow_up(&state, &saved).await;
    Ok((StatusCode::CREATED, Json(entry_of(&saved)?)))
}

/// `PUT /api/catalog/{id}`: replaces a product or project, which may be given another id.
///
/// The `If-Match` header says which version the change starts from: the `revision` of the entry as
/// it was read. Two editors who open the same entry and both save would otherwise undo each other
/// without either knowing, so the second is refused and told to reload.
///
/// # Errors
///
/// As `POST /api/catalog`, and 404 when there is no `id`, 412 when the entry was changed since
/// the version in `If-Match` was read, 428 without `If-Match`. A change that breaks several rules
/// is refused with the first it meets, as the file is at start-up, so fixing one may show the next.
#[utoipa::path(
    put,
    path = "/catalog/{id}",
    operation_id = "replace_catalog_entry",
    params(
        ("id" = String, Path, description = "The id the product or project has now"),
        ("If-Match" = String, Header, description = "The `revision` of the entry as it was read"),
    ),
    request_body = ProductEntry,
    responses(
        (status = axum::http::StatusCode::OK, body = StoredEntry),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::PRECONDITION_FAILED, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ProductProblems),
        (status = axum::http::StatusCode::PRECONDITION_REQUIRED, body = ApiErrorBody),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
    )
)]
pub async fn replace_catalog_entry(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(entry): Json<ProductEntry>,
) -> Result<Json<StoredEntry>, AppError> {
    require_editor(&principal)?;
    let revision = revision_from(&headers)?;
    let saved = state
        .products
        .replace(&id, &revision, entry, changed_by(&principal))
        .await?;
    follow_up(&state, &saved).await;
    Ok(Json(entry_of(&saved)?))
}

/// `DELETE /api/catalog/{id}`: removes a product or project. Tickets already created in Jira are
/// not affected; conversations stored in people's browsers for it stop opening.
///
/// The `If-Match` header says which version is being removed, as for `PUT`.
///
/// # Errors
///
/// 401 without a session, 403 for an account that may not edit, 404 when there is no `id`, 412
/// when the entry was changed since the version in `If-Match` was read, 428 without `If-Match`,
/// 500 when the change cannot be stored.
#[utoipa::path(
    delete,
    path = "/catalog/{id}",
    operation_id = "remove_catalog_entry",
    params(
        ("id" = String, Path, description = "The id of the product or project to remove"),
        ("If-Match" = String, Header, description = "The `revision` of the entry as it was read"),
    ),
    responses(
        (status = axum::http::StatusCode::NO_CONTENT),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::NOT_FOUND, body = ApiErrorBody),
        (status = axum::http::StatusCode::PRECONDITION_FAILED, body = ApiErrorBody),
        (status = axum::http::StatusCode::PRECONDITION_REQUIRED, body = ApiErrorBody),
        (status = axum::http::StatusCode::INTERNAL_SERVER_ERROR, body = ApiErrorBody),
    )
)]
pub async fn remove_catalog_entry(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<StatusCode, AppError> {
    require_editor(&principal)?;
    let revision = revision_from(&headers)?;
    let saved = state
        .products
        .remove(&id, &revision, changed_by(&principal))
        .await?;
    follow_up(&state, &saved).await;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    };

    use super::to_the_end;

    #[tokio::test]
    async fn what_follows_a_change_is_done_although_the_request_is_dropped_meanwhile() {
        let gate = Arc::new(tokio::sync::Notify::new());
        let done = Arc::new(AtomicBool::new(false));
        let request = tokio::spawn(to_the_end({
            let (gate, done) = (Arc::clone(&gate), Arc::clone(&done));
            async move {
                gate.notified().await;
                done.store(true, Ordering::SeqCst);
            }
        }));
        tokio::task::yield_now().await;

        // The client goes away while the follow-up is still waiting.
        request.abort();
        gate.notify_one();

        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while !done.load(Ordering::SeqCst) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the follow-up ran to its end");
    }
}
