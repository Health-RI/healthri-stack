//! Signing in to Atlassian from PO Box, and the helpers that call Jira as the person who did.
//!
//! The flow: the client asks `POST /api/jira/connection/authorize` for an address, the browser
//! goes there and the person approves PO Box in Atlassian, Atlassian sends the browser to
//! `GET /oauth/atlassian/callback` on this server, which trades the code for tokens and sends the
//! browser back to the client. The callback cannot carry the person's Keycloak token (it is a
//! plain browser redirect), so it is public and trusts nothing but its `state`: unguessable,
//! single-use, short-lived and tied to the Keycloak subject that asked.

use std::time::Instant;

use auth_core::Principal;
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderValue, StatusCode, header::CACHE_CONTROL},
    response::{IntoResponse, Redirect, Response},
};
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;

use crate::{
    AppState,
    access::require_product_owner,
    atlassian::AtlassianError,
    connections::SessionError,
    error::{ApiErrorBody, AppError},
    jira::{Epic, JiraError},
};

/// Where the browser lands after the callback, and how: `?jira=connected` and the like.
const OUTCOME_PARAM: &str = "jira";
const OUTCOME_CONNECTED: &str = "connected";
const OUTCOME_FAILED: &str = "failed";
const OUTCOME_NO_SITE: &str = "no_site";
const MAX_RETURN_PATH_CHARS: usize = 200;
/// Who is signed in changes the moment they come back from Atlassian, so a browser must not reuse
/// an earlier answer.
const NO_STORE: &str = "no-store";

/// Whether the person is signed in to Atlassian, and as whom.
#[derive(Debug, Serialize, ToSchema)]
pub struct JiraConnection {
    pub connected: bool,
    /// The name Atlassian knows them by, when connected.
    pub name: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AuthorizeRequest {
    /// The path in the client to come back to afterwards, e.g. `/products/img2catalog`.
    pub return_to: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AuthorizeResponse {
    /// Where to send the browser so the person can approve PO Box in Atlassian.
    pub url: String,
}

/// Whether `path` is a path inside the client and nothing else: a leading slash, no scheme,
/// authority or backslash tricks (`//evil.example`, `/\evil.example`), no whitespace or control
/// characters. The browser is sent back to it, so it must not be a way to send people elsewhere.
fn is_safe_return_path(path: &str) -> bool {
    path.starts_with('/')
        && !path.starts_with("//")
        && path.chars().count() <= MAX_RETURN_PATH_CHARS
        && path
            .chars()
            .all(|c| c != '\\' && !c.is_control() && !c.is_whitespace())
}

/// Where to send the browser after the callback: the client, at `return_to`, with the outcome.
fn back_to_client(client_url: &Url, return_to: &str, outcome: &str) -> String {
    let mut url = client_url
        .join(return_to)
        .unwrap_or_else(|_| client_url.clone());
    url.query_pairs_mut().append_pair(OUTCOME_PARAM, outcome);
    url.to_string()
}

/// `GET /api/jira/connection`: whether the person is signed in to Atlassian.
///
/// # Errors
///
/// 403 without the Product Owner role.
#[utoipa::path(
    get,
    path = "/jira/connection",
    operation_id = "get_jira_connection",
    responses(
        (status = axum::http::StatusCode::OK, body = JiraConnection),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
    )
)]
pub async fn get_jira_connection(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Response, AppError> {
    require_product_owner(&principal)?;
    let name = state.connections.name(&principal.subject).await;
    let body = Json(JiraConnection {
        connected: name.is_some(),
        name,
    });
    Ok(([(CACHE_CONTROL, HeaderValue::from_static(NO_STORE))], body).into_response())
}

/// `POST /api/jira/connection/authorize`: starts signing in to Atlassian.
///
/// # Errors
///
/// 403 without the Product Owner role, 422 for a `return_to` that is not a path in the client.
#[utoipa::path(
    post,
    path = "/jira/connection/authorize",
    operation_id = "authorize_jira",
    request_body = AuthorizeRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = AuthorizeResponse),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
        (status = axum::http::StatusCode::UNPROCESSABLE_ENTITY, body = ApiErrorBody),
    )
)]
pub async fn authorize_jira(
    State(state): State<AppState>,
    principal: Principal,
    Json(request): Json<AuthorizeRequest>,
) -> Result<Json<AuthorizeResponse>, AppError> {
    require_product_owner(&principal)?;
    if !is_safe_return_path(&request.return_to) {
        return Err(AppError::InvalidRequest(
            "return_to must be a path in this app".to_owned(),
        ));
    }
    let url = state
        .connections
        .begin(&principal.subject, request.return_to, Instant::now());
    Ok(Json(AuthorizeResponse {
        url: url.to_string(),
    }))
}

/// `DELETE /api/jira/connection`: forgets the person's Atlassian sign-in on this server. (Taking
/// PO Box's access away from their Atlassian account is done in Atlassian.)
///
/// # Errors
///
/// 403 without the Product Owner role.
#[utoipa::path(
    delete,
    path = "/jira/connection",
    operation_id = "disconnect_jira",
    responses(
        (status = axum::http::StatusCode::NO_CONTENT),
        (status = axum::http::StatusCode::FORBIDDEN, body = ApiErrorBody),
    )
)]
pub async fn disconnect_jira(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<StatusCode, AppError> {
    require_product_owner(&principal)?;
    state.connections.forget(&principal.subject).await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

/// `GET /oauth/atlassian/callback`: where Atlassian sends the browser after the consent screen.
///
/// Always answers with a redirect back to the client, saying how it went in `?jira=`; nothing from
/// the query is echoed.
pub async fn callback(
    State(state): State<AppState>,
    Query(query): Query<CallbackQuery>,
) -> Redirect {
    let pending = query
        .state
        .as_deref()
        .and_then(|value| state.connections.take_pending(value, Instant::now()));
    let Some(pending) = pending else {
        tracing::info!("Atlassian callback with an unknown or expired state");
        return Redirect::to(&back_to_client(&state.client_url, "/", OUTCOME_FAILED));
    };

    let outcome = if let (None, Some(code)) = (&query.error, &query.code) {
        match state.connections.complete(&pending.subject, code).await {
            Ok(_) => OUTCOME_CONNECTED,
            Err(AtlassianError::NoSite) => {
                tracing::info!("the person's Atlassian account cannot reach the Jira site");
                OUTCOME_NO_SITE
            }
            Err(error) => {
                // The kind only: nothing that came back from Atlassian is logged.
                tracing::warn!(%error, "Atlassian sign-in failed");
                OUTCOME_FAILED
            }
        }
    } else {
        tracing::info!("the person did not approve PO Box in Atlassian");
        OUTCOME_FAILED
    };
    Redirect::to(&back_to_client(
        &state.client_url,
        &pending.return_to,
        outcome,
    ))
}

impl AppState {
    /// The token to call Jira with as `subject`.
    ///
    /// # Errors
    ///
    /// [`AppError::JiraNotConnected`] when they have not signed in to Atlassian (or it ended),
    /// [`AppError::JiraUnavailable`] when Atlassian cannot be reached.
    pub async fn jira_session(
        &self,
        subject: &str,
    ) -> Result<crate::connections::Session, AppError> {
        self.connections
            .session(subject)
            .await
            .map_err(|error| match error {
                SessionError::NotConnected => AppError::JiraNotConnected,
                SessionError::Upstream(error) => {
                    tracing::warn!(%error, "refreshing the Atlassian token failed");
                    AppError::JiraUnavailable
                }
            })
    }

    /// Turns a failed Jira call into the answer for the client. A `401` means Atlassian no longer
    /// accepts the person's token (they removed PO Box from their account, say), so the connection
    /// is forgotten and they are asked to sign in again.
    pub async fn jira_failed(&self, subject: &str, error: JiraError) -> AppError {
        if matches!(error, JiraError::Status(401)) {
            self.connections.forget(subject).await;
            return AppError::JiraNotConnected;
        }
        error.into()
    }

    /// The open epics of a project, as `subject` may see them.
    ///
    /// # Errors
    ///
    /// As [`AppState::jira_session`] and [`AppState::jira_failed`].
    pub async fn open_epics(
        &self,
        subject: &str,
        project_key: &str,
    ) -> Result<std::sync::Arc<Vec<Epic>>, AppError> {
        let session = self.jira_session(subject).await?;
        match self.epics.get(subject, &session, project_key).await {
            Ok(epics) => Ok(epics),
            Err(error) => Err(self.jira_failed(subject, error).await),
        }
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn only_a_path_inside_the_client_may_be_returned_to() {
        for good in ["/", "/products/img2catalog", "/products/a?x=1"] {
            assert!(is_safe_return_path(good), "{good}");
        }
        for bad in [
            "",
            "products/a",
            "//evil.example",
            "/\\evil.example",
            "https://evil.example",
            "/a b",
            "/a\nb",
            &format!("/{}", "x".repeat(MAX_RETURN_PATH_CHARS)),
        ] {
            assert!(!is_safe_return_path(bad), "{bad:?}");
        }
    }

    #[test]
    fn the_browser_goes_back_to_the_client_with_the_outcome() {
        let client = Url::parse("https://po-box.example").expect("valid");
        assert_eq!(
            back_to_client(&client, "/products/a", OUTCOME_CONNECTED),
            "https://po-box.example/products/a?jira=connected"
        );
        assert_eq!(
            back_to_client(&client, "/products/a?x=1", OUTCOME_FAILED),
            "https://po-box.example/products/a?x=1&jira=failed"
        );
    }
}
