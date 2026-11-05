//! An in-memory stand-in for the slice of the Dataverse Web API (`OData` v4) that
//! `data-request-server` uses, plus the Microsoft Entra token endpoint it authenticates against.
//!
//! # Why a mock
//!
//! Microsoft publishes no Dataverse container and no emulator of its HTTP API, and there is no
//! maintained open-source one. This serves the same URL shapes and headers over plain HTTP, so
//! the server's real client code (`crates/dataverse`) runs unchanged against it in `docker`-less
//! local development and in Playwright e2e.
//!
//! # What it is not
//!
//! It proves our code's behaviour, not Dataverse's. It implements only what the server needs and
//! rejects the rest with an error rather than guessing: equality-only `$filter`, `$select`,
//! `$top`, single-column `$orderby`, `@odata.bind` lookups, single-request file-column upload and
//! download, and `PATCH` that must carry `If-Match: *` (without it the real Dataverse would
//! *upsert*, which is almost never wanted). It has no schema: any entity set and column is
//! accepted, and a column's type is whatever JSON was written. Its data lives in memory and is
//! gone on restart (`POST /__mock/reset` empties it without one).
//!
//! The real thing still has to be checked: `crates/dataverse`'s contract suite runs the same
//! cases against a real environment when it is pointed at one.

mod handlers;
mod odata;
mod time;

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};

use axum::{
    Json, Router,
    extract::DefaultBodyLimit,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Map, Value, json};
use uuid::Uuid;

/// Where the Web API lives, as under a real environment's host.
pub const API_PREFIX: &str = "/api/data/v9.2";

/// The largest file a file column accepts by default in Dataverse (128 MiB), so an upload the
/// real service would refuse is refused here too.
pub const MAX_FILE_BYTES: usize = 128 * 1024 * 1024;

/// What the token endpoint accepts: the credentials of one application registration.
#[derive(Clone)]
pub struct MockConfig {
    pub client_id: String,
    pub client_secret: String,
}

impl std::fmt::Debug for MockConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MockConfig")
            .field("client_id", &self.client_id)
            .field("client_secret", &"<redacted>")
            .finish()
    }
}

#[derive(Debug)]
pub(crate) struct StoredFile {
    pub name: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Default)]
pub(crate) struct Store {
    pub records: HashMap<String, HashMap<Uuid, Map<String, Value>>>,
    pub files: HashMap<(String, Uuid, String), StoredFile>,
    pub autonumbers: HashMap<String, u64>,
    /// The last `createdon` handed out, in milliseconds, so each new record is later than the last.
    pub last_created_ms: u64,
}

#[derive(Debug)]
struct Inner {
    config: MockConfig,
    /// The one access token the token endpoint hands out; the API accepts only this.
    token: String,
    token_requests: AtomicUsize,
    store: Mutex<Store>,
}

/// Shared state of one running mock.
#[derive(Debug, Clone)]
pub struct MockState(Arc<Inner>);

impl MockState {
    pub(crate) fn config(&self) -> &MockConfig {
        &self.0.config
    }

    pub(crate) fn token(&self) -> &str {
        &self.0.token
    }

    pub(crate) fn count_token_request(&self) {
        self.0.token_requests.fetch_add(1, Ordering::SeqCst);
    }

    /// Runs `f` on the store. Never hold the lock across an `.await`.
    pub(crate) fn with_store<T>(&self, f: impl FnOnce(&mut Store) -> T) -> T {
        // A poisoned lock only means a handler panicked mid-request; the data is still usable
        // for a dev tool, so carry on with it rather than failing every later request.
        let mut guard = self
            .0
            .store
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        f(&mut guard)
    }

    /// How many access tokens have been requested, for tests of token caching.
    #[must_use]
    pub fn token_requests(&self) -> usize {
        self.0.token_requests.load(Ordering::SeqCst)
    }

    /// The access token the API currently accepts.
    #[must_use]
    pub fn issued_token(&self) -> &str {
        &self.0.token
    }
}

/// Builds the mock's router and its shared state.
pub fn app(config: MockConfig) -> (Router, MockState) {
    let state = MockState(Arc::new(Inner {
        config,
        token: Uuid::new_v4().to_string(),
        token_requests: AtomicUsize::new(0),
        store: Mutex::new(Store::default()),
    }));

    let api = format!("{API_PREFIX}/{{*path}}");
    let router = Router::new()
        .route(
            &api,
            get(handlers::read)
                .post(handlers::create)
                .patch(handlers::update)
                .put(handlers::upload_file)
                .delete(handlers::delete_file),
        )
        .route("/{tenant}/oauth2/v2.0/token", post(handlers::token))
        .route("/__mock/reset", post(handlers::reset))
        .route("/health", get(|| async { StatusCode::NO_CONTENT }))
        .layer(DefaultBodyLimit::max(MAX_FILE_BYTES))
        .with_state(state.clone());
    (router, state)
}

/// A Dataverse-shaped error body: `{"error": {"code": ..., "message": ...}}`.
pub(crate) fn odata_error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({ "error": { "code": code, "message": message } })),
    )
        .into_response()
}
