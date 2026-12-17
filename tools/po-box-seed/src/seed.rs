//! Adds the entries that are not stored yet.

use std::time::Duration;

use anyhow::Context;
use po_box_server::product_entry::ProductEntry;
use reqwest::{Client, redirect::Policy};
use url::Url;

use crate::{
    api::Api,
    config::{Config, SessionCookie},
    sign_in::sign_in,
};

/// How long one request may take. The server answers from memory and one database write.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// What a run did, by id.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Report {
    pub added: Vec<String>,
    /// Already stored, and left as they are: someone may have changed them since.
    pub kept: Vec<String>,
}

/// Signs in (or uses the session in `config`), checks the account may edit, and adds each of
/// `entries` that is not stored yet, in order.
///
/// An entry that is stored is never touched, so running it again adds only what is missing and
/// never undoes an edit. The first entry the server refuses stops the run; the ones before it stay
/// added, and the next run goes on from there.
///
/// # Errors
///
/// When signing in fails, the account may not edit, a request fails, or the server refuses an
/// entry.
pub async fn run(config: &Config, entries: &[ProductEntry]) -> anyhow::Result<Report> {
    // Redirects are followed by hand while signing in, because the cookies belong to one host.
    let client = Client::builder()
        .redirect(Policy::none())
        .timeout(REQUEST_TIMEOUT)
        .build()
        .context("could not set up the HTTP client")?;
    let session = match &config.session_cookie {
        Some(session) => session.clone(),
        None => sign_in(&client, &config.server).await?,
    };
    add_missing(&client, &config.server, &session, entries).await
}

async fn add_missing(
    client: &Client,
    server: &Url,
    session: &SessionCookie,
    entries: &[ProductEntry],
) -> anyhow::Result<Report> {
    let api = Api::new(client, server, session);
    api.require_editor().await?;
    let stored = api.stored_ids().await?;
    let mut report = Report::default();
    for entry in entries {
        if stored.contains(&entry.id) {
            report.kept.push(entry.id.clone());
        } else {
            api.add(entry).await?;
            report.added.push(entry.id.clone());
        }
    }
    Ok(report)
}

#[cfg(test)]
// A failed `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    };

    use axum::{
        Json, Router,
        body::Body,
        extract::State,
        http::{HeaderMap, StatusCode, header},
        response::{IntoResponse, Response},
        routing::get,
    };
    use po_box_server::session::{LOGIN_COOKIE, SESSION_COOKIE};
    use serde_json::{Value, json};
    use tokio::net::TcpListener;

    use super::*;
    use crate::entries::entries_from;

    const COMMITTED: &str = include_str!("../products.json");
    const SESSION: &str = "session-of-the-editor";
    const LOGIN: &str = "login-of-this-browser";

    /// A stand-in for PO Box (the sign-in and the calls the seeding makes) and for Atlassian, each
    /// on a port of its own, as the real ones are different hosts.
    struct Stub {
        server: Url,
        atlassian: Url,
        stored: Mutex<Vec<Value>>,
        logins: AtomicUsize,
        may_edit: bool,
        /// An id the server refuses, because of its name.
        refuses: Option<String>,
    }

    fn has_cookie(headers: &HeaderMap, name: &str, value: &str) -> bool {
        headers
            .get_all(header::COOKIE)
            .iter()
            .filter_map(|header| header.to_str().ok())
            .flat_map(|header| header.split("; "))
            .any(|pair| pair == format!("{name}={value}"))
    }

    fn signed_in(headers: &HeaderMap) -> bool {
        has_cookie(headers, SESSION_COOKIE, SESSION)
    }

    fn redirect(to: &str) -> axum::http::response::Builder {
        Response::builder()
            .status(StatusCode::SEE_OTHER)
            .header(header::LOCATION, to)
    }

    /// PO Box: `GET /oauth/atlassian/login` sends the browser to Atlassian and ties the sign-in to
    /// it with a cookie.
    async fn login(State(stub): State<Arc<Stub>>) -> Response {
        stub.logins.fetch_add(1, Ordering::SeqCst);
        redirect(stub.atlassian.join("/authorize").unwrap().as_str())
            .header(
                header::SET_COOKIE,
                format!("{LOGIN_COOKIE}={LOGIN}; HttpOnly"),
            )
            .body(Body::empty())
            .unwrap()
    }

    /// Atlassian approves at once. It is another host, so it must never receive PO Box's cookie.
    async fn authorize(State(stub): State<Arc<Stub>>, headers: HeaderMap) -> Response {
        if headers.contains_key(header::COOKIE) {
            return StatusCode::BAD_REQUEST.into_response();
        }
        redirect(
            stub.server
                .join("/oauth/atlassian/callback?code=c")
                .unwrap()
                .as_str(),
        )
        .body(Body::empty())
        .unwrap()
    }

    /// PO Box: the callback starts the session, for the browser that started the sign-in only.
    async fn callback(headers: HeaderMap) -> Response {
        if !has_cookie(&headers, LOGIN_COOKIE, LOGIN) {
            return StatusCode::BAD_REQUEST.into_response();
        }
        redirect("http://client.invalid/")
            .header(header::SET_COOKIE, format!("{LOGIN_COOKIE}=; Max-Age=0"))
            .header(
                header::SET_COOKIE,
                format!("{SESSION_COOKIE}={SESSION}; HttpOnly"),
            )
            .body(Body::empty())
            .unwrap()
    }

    async fn me(State(stub): State<Arc<Stub>>, headers: HeaderMap) -> Response {
        if !signed_in(&headers) {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        Json(json!({"name": "Test User", "can_edit_products": stub.may_edit})).into_response()
    }

    async fn list(State(stub): State<Arc<Stub>>, headers: HeaderMap) -> Response {
        if !signed_in(&headers) {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        Json(stub.stored.lock().unwrap().clone()).into_response()
    }

    async fn add(
        State(stub): State<Arc<Stub>>,
        headers: HeaderMap,
        Json(entry): Json<Value>,
    ) -> Response {
        if !signed_in(&headers) {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        if !stub.may_edit {
            return StatusCode::FORBIDDEN.into_response();
        }
        if stub.refuses.as_deref() == entry["id"].as_str() {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({"error": "refused", "problems": [
                    {"field": "name", "message": "Fill in a name."}
                ]})),
            )
                .into_response();
        }
        stub.stored.lock().unwrap().push(entry.clone());
        (StatusCode::CREATED, Json(entry)).into_response()
    }

    /// Starts the stand-ins and says where PO Box is.
    async fn start(may_edit: bool, refuses: Option<&str>) -> (Arc<Stub>, Config) {
        let server_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let atlassian_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = |listener: &TcpListener| {
            Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap()
        };
        let stub = Arc::new(Stub {
            server: address(&server_listener),
            atlassian: address(&atlassian_listener),
            stored: Mutex::new(Vec::new()),
            logins: AtomicUsize::new(0),
            may_edit,
            refuses: refuses.map(str::to_owned),
        });
        let server = Router::new()
            .route("/oauth/atlassian/login", get(login))
            .route("/oauth/atlassian/callback", get(callback))
            .route("/api/me", get(me))
            .route("/api/catalog", get(list).post(add))
            .with_state(Arc::clone(&stub));
        let atlassian = Router::new()
            .route("/authorize", get(authorize))
            .with_state(Arc::clone(&stub));
        tokio::spawn(async move { axum::serve(server_listener, server).await });
        tokio::spawn(async move { axum::serve(atlassian_listener, atlassian).await });
        let config = Config {
            server: stub.server.clone(),
            products_file: "unused".into(),
            session_cookie: None,
        };
        (stub, config)
    }

    fn committed_entries() -> Vec<ProductEntry> {
        entries_from(COMMITTED).unwrap()
    }

    fn ids(entries: &[ProductEntry]) -> Vec<String> {
        entries.iter().map(|entry| entry.id.clone()).collect()
    }

    fn stored_ids(stub: &Stub) -> Vec<String> {
        stub.stored
            .lock()
            .unwrap()
            .iter()
            .map(|entry| entry["id"].as_str().unwrap().to_owned())
            .collect()
    }

    #[tokio::test]
    async fn it_signs_in_through_the_redirects_and_adds_every_entry_in_the_files_order() {
        let (stub, config) = start(true, None).await;
        let entries = committed_entries();

        let report = run(&config, &entries).await.unwrap();

        assert_eq!(report.added, ids(&entries));
        assert!(report.kept.is_empty());
        assert_eq!(stored_ids(&stub), ids(&entries));
        // Atlassian answered 400 to a request that carried PO Box's cookie; getting here means the
        // cookie went to PO Box only.
        assert_eq!(stub.logins.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_second_run_adds_nothing_and_leaves_what_an_editor_changed() {
        let (stub, config) = start(true, None).await;
        let entries = committed_entries();
        run(&config, &entries).await.unwrap();
        stub.stored.lock().unwrap()[0]["name"] = json!("Renamed by an editor");

        let report = run(&config, &entries).await.unwrap();

        assert!(report.added.is_empty());
        assert_eq!(report.kept, ids(&entries));
        assert_eq!(
            stub.stored.lock().unwrap()[0]["name"],
            "Renamed by an editor"
        );
        assert_eq!(stored_ids(&stub), ids(&entries));
    }

    #[tokio::test]
    async fn only_what_is_missing_is_added() {
        let (stub, config) = start(true, None).await;
        let entries = committed_entries();
        run(&config, &entries[..2]).await.unwrap();

        let report = run(&config, &entries).await.unwrap();

        assert_eq!(report.kept, ids(&entries[..2]));
        assert_eq!(report.added, ids(&entries[2..]));
        assert_eq!(stored_ids(&stub), ids(&entries));
    }

    #[tokio::test]
    async fn an_account_that_may_not_edit_is_stopped_before_anything_is_added() {
        let (stub, config) = start(false, None).await;

        let error = run(&config, &committed_entries()).await.unwrap_err();

        assert!(error.to_string().contains("product-editor"), "{error}");
        assert!(stored_ids(&stub).is_empty());
    }

    #[tokio::test]
    async fn an_entry_the_server_refuses_stops_the_run_naming_the_input_and_keeps_the_earlier_ones()
    {
        let entries = committed_entries();
        let (stub, config) = start(true, Some(&entries[2].id)).await;

        let error = run(&config, &entries).await.unwrap_err();

        let message = error.to_string();
        assert!(message.contains(&entries[2].id), "{message}");
        assert!(message.contains("name: Fill in a name."), "{message}");
        assert_eq!(stored_ids(&stub), ids(&entries[..2]));
    }

    #[tokio::test]
    async fn a_given_session_is_used_and_nobody_signs_in() {
        let (stub, mut config) = start(true, None).await;
        config.session_cookie = Some(SessionCookie::new(SESSION.to_owned()));

        let report = run(&config, &committed_entries()).await.unwrap();

        assert_eq!(report.added.len(), committed_entries().len());
        assert_eq!(stub.logins.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_session_the_server_does_not_accept_is_explained_and_nothing_is_added() {
        let (stub, mut config) = start(true, None).await;
        config.session_cookie = Some(SessionCookie::new("expired".to_owned()));

        let error = run(&config, &committed_entries()).await.unwrap_err();

        assert!(error.to_string().contains("not accepted"), "{error}");
        assert!(stored_ids(&stub).is_empty());
    }
}
