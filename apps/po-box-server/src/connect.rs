//! Signing in to PO Box with Atlassian, and the helpers that call Jira as the person who did.
//!
//! The flow: the browser goes to `GET /oauth/atlassian/login`, which sends it on to Atlassian to
//! approve PO Box, and Atlassian sends it to `GET /oauth/atlassian/callback`. That trades the code
//! for tokens, finds who the person is and whether they can reach the Jira site, starts their PO
//! Box session (see `session`) and sends the browser back to the client. Both routes are plain
//! browser navigations, so they carry no session and are public: they trust nothing but the
//! `state`, which is unguessable, single-use, short-lived and tied by a cookie to the browser that
//! started the sign-in.

use std::time::Instant;

use atlassian_oauth::{AtlassianError, Session, SessionError};
use auth_core::Principal;
use axum::{
    Extension, Json,
    extract::{Query, State},
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{CACHE_CONTROL, SET_COOKIE},
    },
    response::{AppendHeaders, IntoResponse, Redirect, Response},
};
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;

use crate::{
    AppState,
    error::{ApiErrorBody, AppError},
    jira::{Epic, JiraError},
    product_admin,
    session::{
        LOGIN_COOKIE, SessionId, SessionInfo, clear_cookie, cookie_value, login_cookie_ttl,
        session_cookie, set_cookie,
    },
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

/// Whether the person's Atlassian sign-in is still good, and as whom.
#[derive(Debug, Serialize, ToSchema)]
pub struct JiraConnection {
    pub connected: bool,
    /// The name Atlassian knows them by, when connected.
    pub name: Option<String>,
}

/// `GET /api/me`'s response shape.
#[derive(Debug, Serialize, ToSchema)]
pub struct Me {
    /// The name the person's Atlassian account goes by.
    pub name: String,
    /// Whether the person may change the products and projects, so the client knows whether to
    /// offer the screen. The server checks again on every request that changes them.
    pub can_edit_products: bool,
}

/// A path in the client is the only thing a sign-in may send the browser back to: no authority or
/// backslash tricks (`//evil.example`, `/\evil.example`), no whitespace or control characters.
/// The browser is sent back to it, so it must not be a way to send people elsewhere.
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

/// `GET /api/me`: who is signed in.
///
/// # Errors
///
/// 401 without a session.
#[utoipa::path(
    get,
    path = "/me",
    operation_id = "me",
    responses(
        (status = axum::http::StatusCode::OK, body = Me),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
    )
)]
pub async fn me(principal: Principal) -> Json<Me> {
    Json(Me {
        can_edit_products: product_admin::is_editor(&principal),
        name: principal.display_name.unwrap_or_default(),
    })
}

/// `GET /api/jira/connection`: whether the person's Atlassian sign-in is still good. A session
/// outlives the Atlassian token when the app has no refresh token, so the two can differ.
///
/// # Errors
///
/// 401 without a session.
#[utoipa::path(
    get,
    path = "/jira/connection",
    operation_id = "get_jira_connection",
    responses(
        (status = axum::http::StatusCode::OK, body = JiraConnection),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
    )
)]
pub async fn get_jira_connection(State(state): State<AppState>, principal: Principal) -> Response {
    let name = state.connections.name(&principal.subject).await;
    let body = Json(JiraConnection {
        connected: name.is_some(),
        name,
    });
    ([(CACHE_CONTROL, HeaderValue::from_static(NO_STORE))], body).into_response()
}

/// `POST /api/auth/logout`: ends the person's session and makes the server forget their Atlassian
/// tokens. (Taking PO Box's access away from their Atlassian account is done in Atlassian.)
///
/// # Errors
///
/// 401 without a session.
#[utoipa::path(
    post,
    path = "/auth/logout",
    operation_id = "logout",
    responses(
        (status = axum::http::StatusCode::NO_CONTENT),
        (status = axum::http::StatusCode::UNAUTHORIZED, body = ApiErrorBody),
    )
)]
pub async fn logout(
    State(state): State<AppState>,
    principal: Principal,
    Extension(SessionId(id)): Extension<SessionId>,
) -> Response {
    state.sessions.end(&id);
    state.connections.forget(&principal.subject).await;
    state.epics.forget(&principal.subject).await;
    (
        StatusCode::NO_CONTENT,
        AppendHeaders([(
            SET_COOKIE,
            clear_cookie(crate::session::SESSION_COOKIE, state.secure_cookies),
        )]),
    )
        .into_response()
}

#[derive(Debug, Deserialize)]
pub struct LoginQuery {
    /// The path in the client to come back to afterwards; the home page when absent.
    return_to: Option<String>,
}

/// `GET /oauth/atlassian/login`: sends the browser to Atlassian to approve PO Box.
///
/// # Errors
///
/// 422 for a `return_to` that is not a path in the client.
pub async fn login(
    State(state): State<AppState>,
    Query(query): Query<LoginQuery>,
) -> Result<Response, AppError> {
    let return_to = query.return_to.unwrap_or_else(|| "/".to_owned());
    if !is_safe_return_path(&return_to) {
        return Err(AppError::InvalidRequest(
            "return_to must be a path in this app".to_owned(),
        ));
    }
    let (token, url) = state.connections.begin(return_to, Instant::now());
    Ok((
        // The same value comes back on the callback, which proves it is the browser that started
        // this sign-in that finishes it.
        AppendHeaders([(
            SET_COOKIE,
            set_cookie(
                LOGIN_COOKIE,
                &token,
                login_cookie_ttl(),
                state.secure_cookies,
            ),
        )]),
        Redirect::to(url.as_str()),
    )
        .into_response())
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
/// the query is echoed. When it went well the answer also starts the person's session.
pub async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CallbackQuery>,
) -> Response {
    let clear_login = (SET_COOKIE, clear_cookie(LOGIN_COOKIE, state.secure_cookies));
    let pending = query
        .state
        .as_deref()
        .and_then(|value| state.connections.take_pending(value, Instant::now()));
    // The browser must be the one that started this sign-in, or the callback could be used to sign
    // a person in as someone else.
    let same_browser = query.state.is_some()
        && cookie_value(&headers, LOGIN_COOKIE).as_deref() == query.state.as_deref();
    let Some(pending) = pending.filter(|_| same_browser) else {
        tracing::info!("Atlassian callback with an unknown, expired or foreign state");
        return (
            AppendHeaders([clear_login]),
            Redirect::to(&back_to_client(&state.client_url, "/", OUTCOME_FAILED)),
        )
            .into_response();
    };

    let mut session = None;
    let outcome = if let (None, Some(code)) = (&query.error, &query.code) {
        match state.connections.complete(code).await {
            Ok(identity) => {
                state.epics.forget(&identity.account_id).await;
                session = Some(state.sessions.start(
                    SessionInfo {
                        subject: identity.account_id,
                        name: identity.display_name,
                    },
                    Instant::now(),
                ));
                OUTCOME_CONNECTED
            }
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
    let mut cookies = vec![clear_login];
    if let Some(id) = session {
        cookies.push((SET_COOKIE, session_cookie(&id, state.secure_cookies)));
    }
    (
        AppendHeaders(cookies),
        Redirect::to(&back_to_client(
            &state.client_url,
            &pending.return_to,
            outcome,
        )),
    )
        .into_response()
}

impl AppState {
    /// The token to call Jira with as `subject`.
    ///
    /// # Errors
    ///
    /// [`AppError::JiraNotConnected`] when they have not signed in to Atlassian (or it ended),
    /// [`AppError::JiraUnavailable`] when Atlassian cannot be reached.
    pub async fn jira_session(&self, subject: &str) -> Result<Session, AppError> {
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

    /// The open epics of every Jira project of `product` (its boards), as `subject` may see them,
    /// ordered by summary then key. Each epic says which Jira project it belongs to.
    ///
    /// The projects are read side by side, so the person waits for the slowest one and not for
    /// the sum.
    ///
    /// # Errors
    ///
    /// As [`AppState::open_epics`], for a project that cannot be read: one failing fails the whole
    /// list, because a list without a board's epics would pass for the complete one.
    pub async fn open_product_epics(
        &self,
        subject: &str,
        product: &crate::products::Product,
    ) -> Result<Vec<Epic>, AppError> {
        let mut reads = tokio::task::JoinSet::new();
        for project_key in product.project_keys() {
            let state = self.clone();
            let subject = subject.to_owned();
            let project_key = project_key.to_owned();
            reads.spawn(async move { state.open_epics(&subject, &project_key).await });
        }
        let mut all = Vec::new();
        // Returning early on an error drops the set, which stops the reads still running.
        while let Some(read) = reads.join_next().await {
            // A read that panicked or was cancelled never got an answer from Jira.
            let epics = read.map_err(|_| AppError::JiraUnavailable)??;
            all.extend(epics.iter().cloned());
        }
        all.sort_by(|a, b| a.summary.cmp(&b.summary).then_with(|| a.key.cmp(&b.key)));
        Ok(all)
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
