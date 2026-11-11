//! An in-memory stand-in for the two Piveau hub-repo calls `ncp-sync-server` makes, for local
//! development and for that service's tests.
//!
//! # What it does
//!
//! Follows hub-repo at HealthData@EU Release 8:
//!
//! - `GET /catalogues/{id}/datasets?valueType=identifiers&limit=…&offset=…` lists a catalogue's
//!   dataset ids as a JSON array, sorted, paged by `limit` (at most 5000) and `offset`; `404` for
//!   an unknown catalogue. It insists on `valueType=identifiers`, the only form the client uses.
//! - `GET /datasets/{id}` with `Accept: text/turtle` returns the dataset's Turtle as stored;
//!   `404` for an unknown id, `406` for any other `Accept`.
//!
//! The binary loads its datasets at startup from a directory holding one subdirectory per
//! catalogue, each with `<dataset id>.ttl` files. `PUT` and `DELETE
//! /__mock/catalogues/{catalogue}/datasets/{id}` then add, edit and remove datasets, which is how
//! a person tries out updates, deletes and restores. [`Mock`] offers the same, plus failure
//! injection, to Rust tests.
//!
//! # What it is not
//!
//! It is not Piveau: there is no triple store, no validation and no catalogue record, and the
//! Turtle served is the Turtle stored. What it proves is the sync's behaviour against hub-repo's
//! documented read API, not hub-repo's own output.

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
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use serde_json::json;
use url::Url;

const TURTLE: &str = "text/turtle";
const TURTLE_EXTENSION: &str = ".ttl";
const EXPECTED_VALUE_TYPE: &str = "identifiers";
/// hub-repo's maximum page size.
const MAX_LIMIT: usize = 5000;

#[derive(Debug, Default)]
struct Inner {
    /// catalogue id → the ids of its datasets, sorted.
    catalogues: BTreeMap<String, BTreeSet<String>>,
    /// dataset id → Turtle.
    datasets: BTreeMap<String, String>,
    /// Ids that are listed but whose Turtle answers `500`.
    broken: BTreeSet<String>,
    listing_fails: bool,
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

    /// Adds an empty catalogue (one with datasets is added by [`Mock::put`]).
    pub fn add_catalogue(&self, catalogue_id: &str) {
        self.lock()
            .catalogues
            .entry(catalogue_id.to_owned())
            .or_default();
    }

    /// Adds or replaces a dataset in a catalogue, adding the catalogue if needed.
    pub fn put(&self, catalogue_id: &str, id: &str, turtle: &str) {
        let mut inner = self.lock();
        inner
            .catalogues
            .entry(catalogue_id.to_owned())
            .or_default()
            .insert(id.to_owned());
        inner.datasets.insert(id.to_owned(), turtle.to_owned());
    }

    /// Removes a dataset from every catalogue.
    pub fn remove(&self, id: &str) {
        let mut inner = self.lock();
        inner.datasets.remove(id);
        for ids in inner.catalogues.values_mut() {
            ids.remove(id);
        }
    }

    /// Keeps `id` listed but answers `500` for its Turtle.
    pub fn break_dataset(&self, id: &str) {
        self.lock().broken.insert(id.to_owned());
    }

    pub fn set_listing_fails(&self, fails: bool) {
        self.lock().listing_fails = fails;
    }

    /// Loads `<catalogue>/<dataset id>.ttl` files from `dir`.
    ///
    /// # Errors
    ///
    /// Fails if a directory or file can't be read.
    pub async fn load_dir(&self, dir: &FsPath) -> anyhow::Result<usize> {
        let mut catalogues = tokio::fs::read_dir(dir)
            .await
            .with_context(|| format!("could not read {}", dir.display()))?;
        let mut count = 0;
        while let Some(catalogue) = catalogues.next_entry().await? {
            if !catalogue.file_type().await?.is_dir() {
                continue;
            }
            let catalogue_id = catalogue.file_name().to_string_lossy().into_owned();
            self.add_catalogue(&catalogue_id);
            let mut files = tokio::fs::read_dir(catalogue.path()).await?;
            while let Some(file) = files.next_entry().await? {
                let name = file.file_name().to_string_lossy().into_owned();
                let Some(id) = name.strip_suffix(TURTLE_EXTENSION) else {
                    continue;
                };
                self.put(
                    &catalogue_id,
                    id,
                    &tokio::fs::read_to_string(file.path()).await?,
                );
                count += 1;
            }
        }
        Ok(count)
    }
}

/// The mock's routes and a handle on its (empty) state.
pub fn app() -> (Router, Mock) {
    let mock = Mock::default();
    let router = Router::new()
        .route("/health", get(|| async { Json(json!({ "status": "ok" })) }))
        .route("/catalogues/{catalogue_id}/datasets", get(list_datasets))
        .route("/datasets/{id}", get(dataset))
        .route(
            "/__mock/catalogues/{catalogue_id}/datasets/{id}",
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

async fn list_datasets(
    State(inner): Shared,
    Path(catalogue_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let param = |name: &str| params.get(name).map(String::as_str);
    if param("valueType") != Some(EXPECTED_VALUE_TYPE) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let (Some(Ok(limit)), Some(Ok(offset))) = (
        param("limit").map(str::parse::<usize>),
        param("offset").map(str::parse::<usize>),
    ) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if limit == 0 || limit > MAX_LIMIT {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let inner = lock(&inner);
    if inner.listing_fails {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let Some(ids) = inner.catalogues.get(&catalogue_id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let page: Vec<&String> = ids.iter().skip(offset).take(limit).collect();
    Json(json!(page)).into_response()
}

async fn dataset(State(inner): Shared, Path(id): Path<String>, headers: HeaderMap) -> Response {
    let accept = headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok());
    if accept != Some(TURTLE) {
        return StatusCode::NOT_ACCEPTABLE.into_response();
    }
    let inner = lock(&inner);
    if inner.broken.contains(&id) {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    inner.datasets.get(&id).map_or_else(
        || StatusCode::NOT_FOUND.into_response(),
        |turtle| ([(header::CONTENT_TYPE, TURTLE)], turtle.clone()).into_response(),
    )
}

async fn put_dataset(
    State(inner): Shared,
    Path((catalogue_id, id)): Path<(String, String)>,
    body: Bytes,
) -> StatusCode {
    let Ok(turtle) = String::from_utf8(body.to_vec()) else {
        return StatusCode::BAD_REQUEST;
    };
    tracing::info!(%catalogue_id, %id, "dataset put");
    Mock { inner }.put(&catalogue_id, &id, &turtle);
    StatusCode::NO_CONTENT
}

async fn delete_dataset(
    State(inner): Shared,
    Path((catalogue_id, id)): Path<(String, String)>,
) -> StatusCode {
    tracing::info!(%catalogue_id, %id, "dataset deleted");
    Mock { inner }.remove(&id);
    StatusCode::NO_CONTENT
}
