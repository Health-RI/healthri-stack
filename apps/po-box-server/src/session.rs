//! PO Box's own sign-in: a session the Atlassian callback starts, and the middleware that asks
//! for it.
//!
//! There is no separate login: signing in to Atlassian is how a person signs in to PO Box, and who
//! they are is their Atlassian account. After the callback has checked the person's Atlassian
//! sign-in the server hands the browser an opaque session id in an `HttpOnly` cookie, and the
//! session is kept in memory, like the Atlassian tokens it goes with: a restart means signing in
//! again. Nothing in the cookie says who the person is, and script in the page cannot read it.
//!
//! Because a cookie is sent by the browser on its own, a request that changes something is
//! refused when its `Origin` is not the client's, so another site cannot make a signed-in person's
//! browser act for them. A second, short-lived cookie ties the Atlassian callback to the browser
//! that started the sign-in, so a callback cannot be used to sign someone in as somebody else.

use std::{
    collections::HashMap,
    sync::{Mutex as StdMutex, PoisonError},
    time::{Duration, Instant},
};

use auth_core::Principal;
use axum::{
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use uuid::Uuid;

use crate::{AppState, error::AppError};

/// The cookie that holds the session id.
pub const SESSION_COOKIE: &str = "pob_session";
/// The cookie that ties an Atlassian callback to the browser that started the sign-in.
pub const LOGIN_COOKIE: &str = "pob_login";
/// How long a session lasts before the person signs in again.
const SESSION_TTL: Duration = Duration::from_hours(12);
/// Sessions remembered at once; past it all are forgotten, which only means people sign in again.
const MAX_SESSIONS: usize = 10_000;

/// Who a session belongs to.
#[derive(Debug, Clone)]
pub struct SessionInfo {
    /// The person's Atlassian account id: the key everything of theirs is kept under.
    pub subject: String,
    pub name: String,
}

/// The id of the session a request came with, for the handler that ends it.
#[derive(Debug, Clone)]
pub struct SessionId(pub String);

#[derive(Debug)]
struct Entry {
    info: SessionInfo,
    expires: Instant,
}

#[derive(Debug, Default)]
pub struct Sessions {
    entries: StdMutex<HashMap<String, Entry>>,
}

impl Sessions {
    /// Starts a session for `info` and returns its id.
    pub fn start(&self, info: SessionInfo, now: Instant) -> String {
        // Unguessable: a random v4 id is all that stands between a stranger and a session.
        let id = Uuid::new_v4().to_string();
        let mut entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
        entries.retain(|_, entry| entry.expires > now);
        if entries.len() >= MAX_SESSIONS {
            entries.clear();
        }
        entries.insert(
            id.clone(),
            Entry {
                info,
                expires: now + SESSION_TTL,
            },
        );
        id
    }

    /// Who the session belongs to, while it has not ended or expired.
    pub fn get(&self, id: &str, now: Instant) -> Option<SessionInfo> {
        let entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
        entries
            .get(id)
            .filter(|entry| entry.expires > now)
            .map(|entry| entry.info.clone())
    }

    pub fn end(&self, id: &str) {
        self.entries
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(id);
    }
}

/// The value of the cookie `name` among the request's `Cookie` headers.
#[must_use]
pub fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.to_owned())
}

/// A `Set-Cookie` value: not readable by script, not sent along with another site's requests, and
/// only over https when the server is reached over https.
#[must_use]
pub fn set_cookie(name: &str, value: &str, max_age: Duration, secure: bool) -> HeaderValue {
    let secure = if secure { "; Secure" } else { "" };
    let text = format!(
        "{name}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}{secure}",
        max_age.as_secs()
    );
    // Only ids made here and the constants above go in, all plain ASCII.
    HeaderValue::from_str(&text).unwrap_or_else(|_| HeaderValue::from_static(""))
}

/// A `Set-Cookie` value that makes the browser drop the cookie.
#[must_use]
pub fn clear_cookie(name: &str, secure: bool) -> HeaderValue {
    set_cookie(name, "", Duration::ZERO, secure)
}

/// The session cookie for a session that has just started.
#[must_use]
pub fn session_cookie(id: &str, secure: bool) -> HeaderValue {
    set_cookie(SESSION_COOKIE, id, SESSION_TTL, secure)
}

/// How long a sign-in may take, which is also how long the cookie that ties it to the browser
/// lives.
#[must_use]
pub const fn login_cookie_ttl() -> Duration {
    atlassian_oauth::PENDING_TTL
}

const fn changes_something(method: &Method) -> bool {
    !matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS)
}

/// Lets a request through only with a live session, and gives the handler who it is.
///
/// A request that changes something must also come from the client: when the browser says where
/// the request came from and it is not the client, it is refused.
pub async fn require_session(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let headers = request.headers();
    if changes_something(request.method())
        && let Some(origin) = headers.get(header::ORIGIN)
        && origin.as_bytes() != state.client_origin().as_bytes()
    {
        return AppError::ForeignOrigin.into_response();
    }
    let Some(id) = cookie_value(headers, SESSION_COOKIE) else {
        return AppError::Unauthenticated.into_response();
    };
    let Some(info) = state.sessions.get(&id, Instant::now()) else {
        return AppError::Unauthenticated.into_response();
    };
    // Read on every request, so a role taken away stops applying at the next click and not when
    // the session ends. When they cannot be read the request is refused: not knowing what someone
    // may do is not the same as their being allowed nothing.
    let roles = match state.roles.roles_of(&info.subject).await {
        Ok(roles) => roles,
        Err(error) => {
            tracing::error!(%error, "a person's roles could not be read");
            return AppError::RolesNotRead.into_response();
        }
    };
    request.extensions_mut().insert(Principal {
        subject: info.subject,
        email: None,
        display_name: Some(info.name),
        roles,
    });
    request.extensions_mut().insert(SessionId(id));
    next.run(request).await
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    fn info() -> SessionInfo {
        SessionInfo {
            subject: "acc-1".to_owned(),
            name: "Olivia".to_owned(),
        }
    }

    #[test]
    fn a_session_is_found_until_it_ends_or_expires() {
        let sessions = Sessions::default();
        let now = Instant::now();
        let id = sessions.start(info(), now);
        assert_eq!(
            sessions.get(&id, now).map(|i| i.subject),
            Some("acc-1".to_owned())
        );
        assert!(sessions.get("not-an-id", now).is_none());
        assert!(sessions.get(&id, now + SESSION_TTL).is_none());
        sessions.end(&id);
        assert!(sessions.get(&id, now).is_none());
    }

    #[test]
    fn every_session_gets_its_own_unguessable_id() {
        let sessions = Sessions::default();
        let now = Instant::now();
        assert_ne!(sessions.start(info(), now), sessions.start(info(), now));
    }

    #[test]
    fn cookies_are_read_by_name_from_any_cookie_header() {
        let mut headers = HeaderMap::new();
        headers.append(
            header::COOKIE,
            HeaderValue::from_static("a=1; pob_session=abc"),
        );
        headers.append(header::COOKIE, HeaderValue::from_static("b=2"));
        assert_eq!(
            cookie_value(&headers, "pob_session").as_deref(),
            Some("abc")
        );
        assert_eq!(cookie_value(&headers, "b").as_deref(), Some("2"));
        assert_eq!(cookie_value(&headers, "missing"), None);
    }

    #[test]
    fn the_session_cookie_cannot_be_read_by_script_or_sent_by_another_site() {
        let text = session_cookie("abc", true);
        let text = text.to_str().expect("ascii");
        assert!(text.starts_with("pob_session=abc;"));
        for attribute in ["HttpOnly", "SameSite=Lax", "Secure", "Path=/"] {
            assert!(text.contains(attribute), "{attribute}");
        }
        assert!(
            !session_cookie("abc", false)
                .to_str()
                .expect("ascii")
                .contains("Secure")
        );
    }

    #[test]
    fn clearing_a_cookie_expires_it_at_once() {
        let value = clear_cookie("pob_session", false);
        let value = value.to_str().expect("ascii");
        assert!(value.starts_with("pob_session=;"));
        assert!(value.contains("Max-Age=0"));
    }
}
