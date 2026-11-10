//! A stand-in for the National Dispatcher, following its asynchronous flow: a submission is
//! answered with a `databaseId`; `trackOutgoingMessage` finds its message from the second
//! lookup on; its verification reports first `404`, then say `DELIVERED`, and only on the next
//! lookup carry the final report. The final outcome is applied to the fake's own catalogue the
//! first time it is reported, so tests can check what the NCP ends up holding.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde_json::{Value, json};
use url::Url;

pub const API_KEY: &str = "test-api-key";
const DOMIBUS_SUFFIX: &str = "@domibus.eu";

/// What the NCP will make of the next submissions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Succeed,
    /// A `FAILED` report with this error code.
    Fail(&'static str),
    /// Never gets past `DELIVERED`.
    Never,
}

#[derive(Debug, Clone, PartialEq, Eq)]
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

#[derive(Clone)]
pub struct FakeDispatcher {
    pub addr: SocketAddr,
    inner: Arc<Mutex<Inner>>,
}

impl FakeDispatcher {
    pub async fn start() -> Self {
        let inner = Arc::new(Mutex::new(Inner {
            outcome: Outcome::Succeed,
            reject_next: None,
            delete_has_body: true,
            counter: 0,
            messages: BTreeMap::new(),
            datasets: BTreeMap::new(),
            submissions: Vec::new(),
        }));
        let router = Router::new()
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
            .with_state(inner.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await });
        Self { addr, inner }
    }

    pub fn base_url(&self) -> Url {
        Url::parse(&format!("http://{}", self.addr)).unwrap()
    }

    pub fn set_outcome(&self, outcome: Outcome) {
        self.inner.lock().unwrap().outcome = outcome;
    }

    /// Answers the next submission with `status` instead of accepting it.
    pub fn reject_next(&self, status: StatusCode) {
        self.inner.lock().unwrap().reject_next = Some(status);
    }

    /// Whether a delete is answered with a `databaseId` body (the default) or an empty `200`,
    /// which is all the Dispatcher's API documents. An empty one is applied straight away.
    pub fn set_delete_has_body(&self, has_body: bool) {
        self.inner.lock().unwrap().delete_has_body = has_body;
    }

    /// What the NCP holds: objectId → Turtle.
    pub fn datasets(&self) -> BTreeMap<String, String> {
        self.inner.lock().unwrap().datasets.clone()
    }

    /// Puts a dataset in the NCP's catalogue directly, as if published some other way.
    pub fn insert_dataset(&self, object_id: &str, turtle: &str) {
        self.inner
            .lock()
            .unwrap()
            .datasets
            .insert(object_id.to_owned(), turtle.to_owned());
    }

    pub fn submissions(&self) -> Vec<(Op, Option<String>)> {
        self.inner.lock().unwrap().submissions.clone()
    }
}

type Shared = State<Arc<Mutex<Inner>>>;

fn authorized(headers: &HeaderMap) -> bool {
    headers.get("x-api-key").and_then(|v| v.to_str().ok()) == Some(API_KEY)
}

fn submit(
    inner: &Arc<Mutex<Inner>>,
    headers: &HeaderMap,
    op: Op,
    object_id: Option<String>,
    turtle: Option<String>,
) -> Result<String, StatusCode> {
    if !authorized(headers) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let mut inner = inner.lock().unwrap();
    inner.submissions.push((op.clone(), object_id.clone()));
    if let Some(status) = inner.reject_next.take() {
        return Err(status);
    }
    inner.counter += 1;
    let database_id = format!("db-{}", inner.counter);
    let outcome = inner.outcome.clone();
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

fn is_turtle(headers: &HeaderMap) -> bool {
    headers.get("content-type").and_then(|v| v.to_str().ok()) == Some("text/turtle")
}

async fn create(State(inner): Shared, headers: HeaderMap, body: Bytes) -> Response {
    if !is_turtle(&headers) {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    }
    let turtle = String::from_utf8(body.to_vec()).unwrap();
    match submit(&inner, &headers, Op::Create, None, Some(turtle)) {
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
    if !is_turtle(&headers) {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    }
    let turtle = String::from_utf8(body.to_vec()).unwrap();
    match submit(
        &inner,
        &headers,
        Op::Update,
        Some(object_id.clone()),
        Some(turtle),
    ) {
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
    let has_body = inner.lock().unwrap().delete_has_body;
    match submit(&inner, &headers, Op::Delete, Some(object_id.clone()), None) {
        Ok(id) if has_body => {
            Json(json!({ "databaseId": id, "operation": "delete" })).into_response()
        }
        Ok(id) => {
            let mut inner = inner.lock().unwrap();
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
    if !authorized(&headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let mut inner = inner.lock().unwrap();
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
        "domibusMessageId": [format!("{database_id}-msg{DOMIBUS_SUFFIX}")],
        "domibusStatus": "ACKNOWLEDGED",
    }))
    .into_response()
}

async fn verifications(
    State(inner): Shared,
    Path(correlation_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let mut guard = inner.lock().unwrap();
    let inner = &mut *guard;
    let Some(database_id) = correlation_id.strip_suffix("-msg") else {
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
            Outcome::Fail(code) => failed(&correlation_id, code),
            Outcome::Succeed => apply(
                &mut inner.datasets,
                &mut inner.counter,
                message,
                &correlation_id,
            ),
        };
        message.report = Some(report);
    }
    Json(json!([delivered, message.report.clone().unwrap()])).into_response()
}

fn failed(correlation_id: &str, code: &str) -> Value {
    json!({
        "correlationId": correlation_id,
        "status": "FAILED",
        "BusinessError": {
            "errorCode": code,
            "errorDescription": "rejected by the fake",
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
            datasets.insert(object_id.clone(), message.turtle.clone().unwrap());
            message.object_id = Some(object_id);
        }
        Op::Update | Op::Delete => {
            let object_id = message.object_id.clone().unwrap();
            if !datasets.contains_key(&object_id) {
                return failed(correlation_id, "ERR_HD_0404");
            }
            if message.op == Op::Update {
                datasets.insert(object_id, message.turtle.clone().unwrap());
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
