//! Signs in the way a browser does, through the Atlassian stand-in.
//!
//! PO Box has no login of its own: `GET /oauth/atlassian/login` sends the browser to Atlassian,
//! Atlassian sends it to PO Box's callback, and the callback answers with the session cookie. The
//! stand-in (`tools/jira-mock`) approves at once, so following the redirects by hand, carrying the
//! cookies the server sets, ends with a session and no one clicking anything. Against a real
//! Atlassian site this stops at its consent screen; use `PO_BOX_SESSION_COOKIE` there.

use anyhow::{Context, bail};
use po_box_server::session::SESSION_COOKIE;
use reqwest::{
    Client, Response,
    header::{COOKIE, LOCATION, SET_COOKIE},
};
use url::Url;

use crate::config::SessionCookie;

const LOGIN_PATH: &str = "/oauth/atlassian/login";
/// The sign-in is three requests: PO Box's login, Atlassian's authorize, PO Box's callback. A few
/// more than that is allowed, and no more, so a redirect loop ends.
const MAX_REDIRECTS: usize = 6;

/// The session of the person the Atlassian stand-in approves.
///
/// # Errors
///
/// When a request fails, when a redirect cannot be followed, or when the sign-in ends without a
/// session (a consent screen that needs a person, or a refused sign-in).
pub async fn sign_in(client: &Client, server: &Url) -> anyhow::Result<SessionCookie> {
    // The cookies PO Box has set, which go back to PO Box and nowhere else.
    let mut cookies: Vec<(String, String)> = Vec::new();
    let mut next = server
        .join(LOGIN_PATH)
        .context("PO_BOX_URL is not a base URL")?;
    for _ in 0..MAX_REDIRECTS {
        let to_server = next.origin() == server.origin();
        let mut request = client.get(next.clone());
        if to_server && !cookies.is_empty() {
            request = request.header(COOKIE, cookie_header(&cookies));
        }
        let response = request
            .send()
            .await
            .with_context(|| format!("could not reach {}", next.origin().ascii_serialization()))?;
        if to_server {
            remember_cookies(&response, &mut cookies);
            if let Some((_, session)) = cookies.iter().find(|(name, _)| name == SESSION_COOKIE) {
                return Ok(SessionCookie::new(session.clone()));
            }
        }
        if !response.status().is_redirection() {
            bail!(
                "signing in ended with {} and no session: the Atlassian stand-in must approve at \
                 once (is jira-mock the one PO Box is set up with?), or set PO_BOX_SESSION_COOKIE",
                response.status()
            );
        }
        let location = response
            .headers()
            .get(LOCATION)
            .and_then(|value| value.to_str().ok())
            .context("a redirect without a usable Location")?;
        next = next
            .join(location)
            .context("a redirect to something that is not a URL")?;
    }
    bail!("signing in redirected more than {MAX_REDIRECTS} times without a session")
}

/// `Cookie` header value for `cookies`.
pub fn cookie_header(cookies: &[(String, String)]) -> String {
    cookies
        .iter()
        .map(|(name, value)| format!("{name}={value}"))
        .collect::<Vec<_>>()
        .join("; ")
}

/// Applies what `response` sets: a cookie with a value is kept (replacing one of that name), one
/// with none is the server taking it away.
fn remember_cookies(response: &Response, cookies: &mut Vec<(String, String)>) {
    for header in response.headers().get_all(SET_COOKIE) {
        let Some((name, value)) = header
            .to_str()
            .ok()
            .and_then(|text| text.split(';').next())
            .and_then(|pair| pair.split_once('='))
        else {
            continue;
        };
        cookies.retain(|(known, _)| known != name);
        if !value.is_empty() {
            cookies.push((name.to_owned(), value.to_owned()));
        }
    }
}

/// The cookie the API calls carry.
#[must_use]
pub fn session_header(session: &SessionCookie) -> String {
    cookie_header(&[(SESSION_COOKIE.to_owned(), session.as_str().to_owned())])
}
