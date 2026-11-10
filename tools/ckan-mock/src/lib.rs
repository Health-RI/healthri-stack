//! An in-memory stand-in for the two CKAN calls `ncp-sync-server` makes, for local development
//! and for that service's tests.
//!
//! # What it does
//!
//! - `GET /api/3/action/package_search` lists dataset ids the way CKAN does, paged by `rows` and
//!   `start` and sorted by id. It insists on the `fq=dataset_type:dataset`, `fl=id` and
//!   `sort=id asc` the client sends, so a client that stops sending them fails loudly.
//! - `GET /dataset/{id}.ttl?profiles=euro_health_dcat_ap` returns a dataset's Turtle as stored,
//!   `404` for an unknown id.
//!
//! The binary loads its datasets from a directory of `<id>.ttl` files at startup; `PUT` and
//! `DELETE /__mock/datasets/{id}` then edit, add and remove them, which is how a person tries
//! out updates, deletes and restores. [`Mock`] offers the same, plus failure injection, to Rust
//! tests.
//!
//! # What it is not
//!
//! It is not CKAN and doesn't render anything: the Turtle served is the Turtle stored, so what
//! it proves is the sync's behaviour, not ckanext-dcat's output. For that, point the sync at a
//! real CKAN (Health-RI's test instance is readable without credentials).

// Each handler holds the state's lock for the whole of its (tiny) body on purpose: one handler
// is one atomic step of the mocked service.
#![allow(
    clippy::significant_drop_tightening,
    clippy::significant_drop_in_scrutinee
)]

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::net::SocketAddr;
use std::path::Path as FsPath;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use anyhow::Context;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use serde_json::json;
use url::Url;
use uuid::Uuid;

const TURTLE: &str = "text/turtle";
const TURTLE_EXTENSION: &str = ".ttl";
const EXPECTED_FQ: &str = "dataset_type:dataset";
const EXPECTED_FL: &str = "id";
const EXPECTED_SORT: &str = "id asc";
const EXPECTED_PROFILE: &str = "euro_health_dcat_ap";

#[derive(Debug, Default)]
struct Inner {
    /// id → Turtle, sorted by id as `sort=id asc` asks.
    datasets: BTreeMap<Uuid, String>,
    /// Ids that are listed but whose Turtle answers `500`.
    broken: BTreeSet<Uuid>,
    listing_fails: bool,
    /// Added to the announced count, as if datasets appeared while the listing was read.
    count_drift: usize,
}

/// A handle on a running mock's state. Cheap to clone; clones share it.
#[derive(Debug, Clone, Default)]
pub struct Mock {
    inner: Arc<Mutex<Inner>>,
}

impl Mock {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        lock(&self.inner)
    }

    /// Adds or replaces a dataset.
    pub fn put(&self, id: Uuid, turtle: &str) {
        self.lock().datasets.insert(id, turtle.to_owned());
    }

    pub fn remove(&self, id: Uuid) {
        self.lock().datasets.remove(&id);
    }

    /// Keeps `id` listed but answers `500` for its Turtle.
    pub fn break_dataset(&self, id: Uuid) {
        self.lock().broken.insert(id);
    }

    pub fn set_listing_fails(&self, fails: bool) {
        self.lock().listing_fails = fails;
    }

    pub fn set_count_drift(&self, drift: usize) {
        self.lock().count_drift = drift;
    }

    /// Loads every `<id>.ttl` file in `dir`.
    ///
    /// # Errors
    ///
    /// Fails if the directory can't be read, or a `.ttl` file isn't named after a UUID.
    pub async fn load_dir(&self, dir: &FsPath) -> anyhow::Result<usize> {
        let mut entries = tokio::fs::read_dir(dir)
            .await
            .with_context(|| format!("could not read {}", dir.display()))?;
        let mut count = 0;
        while let Some(entry) = entries.next_entry().await? {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(TURTLE_EXTENSION) else {
                continue;
            };
            let id: Uuid = id
                .parse()
                .with_context(|| format!("{name} is not named <uuid>.ttl"))?;
            self.put(id, &tokio::fs::read_to_string(entry.path()).await?);
            count += 1;
        }
        Ok(count)
    }
}

/// The mock's routes and a handle on its (empty) state.
pub fn app() -> (Router, Mock) {
    let mock = Mock::default();
    let router = Router::new()
        .route("/health", get(|| async { Json(json!({ "status": "ok" })) }))
        .route("/api/3/action/package_search", get(package_search))
        .route("/dataset/{file}", get(dataset))
        .route(
            "/__mock/datasets/{id}",
            put(put_dataset).delete(delete_dataset),
        )
        .with_state(mock.inner.clone());
    (router, mock)
}

/// A mock on a free local port, for tests: its base URL and its handle.
///
/// # Errors
///
/// Fails if no local port can be bound.
pub async fn spawn() -> anyhow::Result<(Url, Mock)> {
    let (router, mock) = app();
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await?;
    let base_url = Url::parse(&format!("http://{}", listener.local_addr()?))?;
    tokio::spawn(async move { axum::serve(listener, router).await });
    Ok((base_url, mock))
}

type Shared = State<Arc<Mutex<Inner>>>;

fn lock(inner: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
    // No handler can panic halfway through an update.
    inner.lock().unwrap_or_else(PoisonError::into_inner)
}

async fn package_search(
    State(inner): Shared,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let param = |name: &str| params.get(name).map(String::as_str);
    if param("fq") != Some(EXPECTED_FQ)
        || param("fl") != Some(EXPECTED_FL)
        || param("sort") != Some(EXPECTED_SORT)
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let (Some(Ok(rows)), Some(Ok(start))) = (
        param("rows").map(str::parse::<usize>),
        param("start").map(str::parse::<usize>),
    ) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let inner = lock(&inner);
    if inner.listing_fails {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let results: Vec<_> = inner
        .datasets
        .keys()
        .skip(start)
        .take(rows)
        .map(|id| json!({ "id": id }))
        .collect();
    Json(json!({
        "help": "package_search",
        "success": true,
        "result": { "count": inner.datasets.len() + inner.count_drift, "results": results },
    }))
    .into_response()
}

async fn dataset(
    State(inner): Shared,
    Path(file): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    if params.get("profiles").map(String::as_str) != Some(EXPECTED_PROFILE) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Some(id) = file
        .strip_suffix(TURTLE_EXTENSION)
        .and_then(|id| id.parse::<Uuid>().ok())
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let inner = lock(&inner);
    if inner.broken.contains(&id) {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    inner.datasets.get(&id).map_or_else(
        || StatusCode::NOT_FOUND.into_response(),
        |turtle| ([(header::CONTENT_TYPE, TURTLE)], turtle.clone()).into_response(),
    )
}

async fn put_dataset(State(inner): Shared, Path(id): Path<Uuid>, body: Bytes) -> StatusCode {
    let Ok(turtle) = String::from_utf8(body.to_vec()) else {
        return StatusCode::BAD_REQUEST;
    };
    tracing::info!(%id, "dataset put");
    Mock { inner }.put(id, &turtle);
    StatusCode::NO_CONTENT
}

async fn delete_dataset(State(inner): Shared, Path(id): Path<Uuid>) -> StatusCode {
    tracing::info!(%id, "dataset deleted");
    Mock { inner }.remove(id);
    StatusCode::NO_CONTENT
}
