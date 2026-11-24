//! An in-memory stand-in for the slice of the HealthData@EU National Dispatcher API that
//! `ncp-sync-server` uses, for local development and for that service's tests.
//!
//! # What it does
//!
//! It follows the real Dispatcher's asynchronous flow, as its `OpenAPI` document and Health-RI's
//! CAT-412 test describe it: a create, update or delete is answered with a `databaseId` only;
//! `trackOutgoingMessage/byDbId` finds the submission's eDelivery message from the second lookup
//! on; that message's verification reports first `404`, then say `DELIVERED`, and only on the
//! next lookup carry the final `SUCCESS` (with the NCP's `objectId`) or `FAILED` report. A
//! successful submission is applied to the mock's own catalogue the first time its final report
//! is read, so what "the NCP" holds can be inspected. Like the real one, a POST always creates a
//! new dataset, however identical to an existing one.
//!
//! # What it is not
//!
//! It proves the client's behaviour against the documented protocol, not the real Dispatcher's.
//! It doesn't validate the RDF (anything is accepted as Turtle), has no eDelivery, no retries
//! and no timing: progress is counted in lookups, not seconds. Its data lives in memory and is
//! gone on restart. For the real thing locally, Health-RI's `healthdata-eu-catalogue-poc` runs
//! the actual National Dispatcher in its `exchange` profile (see `docs/development/ncp-sync/index.md`).
//!
//! # Controls
//!
//! Besides the Dispatcher's own routes, `/__mock/*` routes (no API key) let a person or a test
//! steer it: `GET /__mock/datasets` lists what the NCP holds, `PUT /__mock/outcome` sets how
//! later submissions end, and `POST /__mock/reset` empties it. [`Mock`] offers the same, and a
//! little more, to Rust tests.

// Each handler holds the state's lock for the whole of its (tiny) body on purpose: one handler
// is one atomic step of the mocked service.
#![allow(
    clippy::significant_drop_tightening,
    clippy::significant_drop_in_scrutinee
)]

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

const API_KEY_HEADER: &str = "x-api-key";
const TURTLE: &str = "text/turtle";
const DOMIBUS_SUFFIX: &str = "@domibus.eu";
/// The mock's correlation ids are the database id plus this.
const MESSAGE_SUFFIX: &str = "-msg";

/// How the NCP will end the next submissions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Succeed,
    /// A `FAILED` report with this error code.
    Fail(String),
    /// Never gets past `DELIVERED`.
    Never,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    Create,
    Update,
    Delete,
}

#[derive(Debug)]
struct Message {
    op: Op,
    /// The dataset an update or delete addresses; for a create, the id it is given on success.
    object_id: Option<String>,
    turtle: Option<String>,
    outcome: Outcome,
    track_lookups: u32,
    verification_lookups: u32,
    /// The final report, once it has been produced.
    report: Option<Value>,
}

#[derive(Debug)]
struct Inner {
    api_key: String,
    outcome: Outcome,
    reject_next: Option<StatusCode>,
    delete_has_body: bool,
    counter: u32,
    messages: BTreeMap<String, Message>,
    /// What the NCP holds: objectId → Turtle.
    datasets: BTreeMap<String, String>,
    /// Every submission received, accepted or not.
    submissions: Vec<(Op, Option<String>)>,
}

/// A handle on a running mock's state. Cheap to clone; clones share it.
#[derive(Debug, Clone)]
pub struct Mock {
    inner: Arc<Mutex<Inner>>,
}

impl Mock {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        lock(&self.inner)
    }

    pub fn set_outcome(&self, outcome: Outcome) {
        self.lock().outcome = outcome;
    }

    /// Answers the next submission with `status` instead of accepting it.
    pub fn reject_next(&self, status: StatusCode) {
        self.lock().reject_next = Some(status);
    }

    /// Whether a delete is answered with a `databaseId` body (the default) or an empty `200`,
    /// which is all the Dispatcher's API documents. An empty one is applied straight away.
    pub fn set_delete_has_body(&self, has_body: bool) {
        self.lock().delete_has_body = has_body;
    }

    /// What the NCP holds: objectId → Turtle.
    #[must_use]
    pub fn datasets(&self) -> BTreeMap<String, String> {
        self.lock().datasets.clone()
    }

    /// Puts a dataset in the NCP's catalogue directly, as if published some other way.
    pub fn insert_dataset(&self, object_id: &str, turtle: &str) {
        self.lock()
            .datasets
            .insert(object_id.to_owned(), turtle.to_owned());
    }

    /// Every submission received, accepted or not, oldest first.
    #[must_use]
    pub fn submissions(&self) -> Vec<(Op, Option<String>)> {
        self.lock().submissions.clone()
    }

    /// Forgets everything and goes back to succeeding.
    pub fn reset(&self) {
        let mut inner = self.lock();
        inner.outcome = Outcome::Succeed;
        inner.reject_next = None;
        inner.delete_has_body = true;
        inner.messages.clear();
        inner.datasets.clear();
        inner.submissions.clear();
    }
}

/// The mock's routes, expecting `api_key` in `X-API-Key`, and a handle on its state.
pub fn app(api_key: &str) -> (Router, Mock) {
    let inner = Arc::new(Mutex::new(Inner {
        api_key: api_key.to_owned(),
        outcome: Outcome::Succeed,
        reject_next: None,
        delete_has_body: true,
        counter: 0,
        messages: BTreeMap::new(),
        datasets: BTreeMap::new(),
        submissions: Vec::new(),
    }));
    let router = Router::new()
        .route("/health", get(|| async { Json(json!({ "status": "ok" })) }))
        .route("/national-dispatcher/datasets", post(create))
        .route(
            "/national-dispatcher/datasets/{object_id}",
            put(update).delete(delete),
        )
        .route(
            "/national-dispatcher/trackOutgoingMessage/byDbId/{database_id}",
            get(track),
        )
        .route(
            "/national-dispatcher/incomingVerifications/{correlation_id}",
            get(verifications),
        )
        .route("/__mock/datasets", get(list_datasets))
        .route("/__mock/outcome", put(set_outcome))
        .route("/__mock/reset", post(reset))
        .with_state(inner.clone());
    (router, Mock { inner })
}

/// A mock on a free local port, for tests: its base URL and its handle.
///
/// # Errors
///
/// Fails if no local port can be bound.
pub async fn spawn(api_key: &str) -> anyhow::Result<(Url, Mock)> {
    let (router, mock) = app(api_key);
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

fn authorized(inner: &Inner, headers: &HeaderMap) -> bool {
    headers
        .get(API_KEY_HEADER)
        .and_then(|value| value.to_str().ok())
        == Some(inner.api_key.as_str())
}

fn is_turtle(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        == Some(TURTLE)
}

/// Records a submission and returns its database id, or the status to refuse it with.
fn submit(
    inner: &mut Inner,
    headers: &HeaderMap,
    op: Op,
    object_id: Option<String>,
    body: Option<&Bytes>,
) -> Result<String, StatusCode> {
    if !authorized(inner, headers) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let turtle = match body {
        None => None,
        Some(_) if !is_turtle(headers) => return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
        Some(body) => Some(String::from_utf8(body.to_vec()).map_err(|_| StatusCode::BAD_REQUEST)?),
    };
    inner.submissions.push((op, object_id.clone()));
    if let Some(status) = inner.reject_next.take() {
        return Err(status);
    }
    inner.counter += 1;
    let database_id = format!("db-{}", inner.counter);
    let outcome = inner.outcome.clone();
    tracing::info!(?op, object_id = object_id.as_deref().unwrap_or_default(), %database_id,
        "submission received");
    inner.messages.insert(
        database_id.clone(),
        Message {
            op,
            object_id,
            turtle,
            outcome,
            track_lookups: 0,
            verification_lookups: 0,
            report: None,
        },
    );
    Ok(database_id)
}

async fn create(State(inner): Shared, headers: HeaderMap, body: Bytes) -> Response {
    match submit(&mut lock(&inner), &headers, Op::Create, None, Some(&body)) {
        Ok(id) => Json(json!({ "databaseId": id, "operation": "create" })).into_response(),
        Err(status) => status.into_response(),
    }
}

async fn update(
    State(inner): Shared,
    Path(object_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let submitted = submit(
        &mut lock(&inner),
        &headers,
        Op::Update,
        Some(object_id.clone()),
        Some(&body),
    );
    match submitted {
        Ok(id) => Json(json!({ "databaseId": id, "objectId": object_id, "operation": "update" }))
            .into_response(),
        Err(status) => status.into_response(),
    }
}

async fn delete(
    State(inner): Shared,
    Path(object_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let mut inner = lock(&inner);
    match submit(
        &mut inner,
        &headers,
        Op::Delete,
        Some(object_id.clone()),
        None,
    ) {
        Ok(id) if inner.delete_has_body => {
            Json(json!({ "databaseId": id, "operation": "delete" })).into_response()
        }
        Ok(id) => {
            inner.messages.remove(&id);
            inner.datasets.remove(&object_id);
            StatusCode::OK.into_response()
        }
        Err(status) => status.into_response(),
    }
}

async fn track(
    State(inner): Shared,
    Path(database_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let mut inner = lock(&inner);
    if !authorized(&inner, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Some(message) = inner.messages.get_mut(&database_id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    message.track_lookups += 1;
    if message.track_lookups == 1 {
        // Not handed to eDelivery yet.
        return StatusCode::NOT_FOUND.into_response();
    }
    Json(json!({
        "_id": database_id,
        "type": "dataset",
        "domibusMessageId": [format!("{database_id}{MESSAGE_SUFFIX}{DOMIBUS_SUFFIX}")],
        "domibusStatus": "ACKNOWLEDGED",
    }))
    .into_response()
}

async fn verifications(
    State(inner): Shared,
    Path(correlation_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let mut guard = lock(&inner);
    let inner = &mut *guard;
    if !authorized(inner, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Some(database_id) = correlation_id.strip_suffix(MESSAGE_SUFFIX) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(message) = inner.messages.get_mut(database_id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    message.verification_lookups += 1;
    let delivered = json!({ "correlationId": correlation_id, "status": "DELIVERED" });
    match message.verification_lookups {
        1 => return StatusCode::NOT_FOUND.into_response(),
        2 => return Json(json!([delivered])).into_response(),
        _ => {}
    }
    if message.report.is_none() {
        let report = match message.outcome.clone() {
            Outcome::Never => return Json(json!([delivered])).into_response(),
            Outcome::Fail(code) => failed(&correlation_id, &code),
            Outcome::Succeed => apply(
                &mut inner.datasets,
                &mut inner.counter,
                message,
                &correlation_id,
            ),
        };
        tracing::info!(op = ?message.op, %correlation_id, status = %report["status"],
            object_id = message.object_id.as_deref().unwrap_or_default(), "final report");
        message.report = Some(report);
    }
    Json(json!([delivered, message.report.clone()])).into_response()
}

fn failed(correlation_id: &str, code: &str) -> Value {
    json!({
        "correlationId": correlation_id,
        "status": "FAILED",
        "BusinessError": {
            "errorCode": code,
            "errorDescription": "rejected by the mock",
            "errorDetails": "a validation report quoting the record's values",
        },
    })
}

/// Applies a successful submission to the catalogue and returns its report.
fn apply(
    datasets: &mut BTreeMap<String, String>,
    counter: &mut u32,
    message: &mut Message,
    correlation_id: &str,
) -> Value {
    match message.op {
        Op::Create => {
            *counter += 1;
            let object_id = format!("object-{counter}");
            datasets.insert(
                object_id.clone(),
                message.turtle.clone().unwrap_or_default(),
            );
            message.object_id = Some(object_id);
        }
        Op::Update | Op::Delete => {
            let object_id = message.object_id.clone().unwrap_or_default();
            if !datasets.contains_key(&object_id) {
                return failed(correlation_id, "ERR_HD_0404");
            }
            if message.op == Op::Update {
                datasets.insert(object_id, message.turtle.clone().unwrap_or_default());
            } else {
                datasets.remove(&object_id);
            }
        }
    }
    json!({
        "correlationId": correlation_id,
        "status": "SUCCESS",
        "objectId": message.object_id,
        "BusinessError": null,
    })
}

async fn list_datasets(State(inner): Shared) -> Json<BTreeMap<String, String>> {
    Json(lock(&inner).datasets.clone())
}

async fn set_outcome(State(inner): Shared, Json(outcome): Json<Outcome>) -> StatusCode {
    tracing::info!(?outcome, "outcome of later submissions set");
    lock(&inner).outcome = outcome;
    StatusCode::NO_CONTENT
}

async fn reset(State(inner): Shared) -> StatusCode {
    Mock { inner }.reset();
    StatusCode::NO_CONTENT
}
