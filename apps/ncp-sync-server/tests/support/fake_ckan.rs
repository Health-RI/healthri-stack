//! A stand-in for the two CKAN calls the service makes: `package_search` (honouring `rows`,
//! `start`, and checking the `fq`/`fl`/`sort` the client must send) and
//! `/dataset/{id}.ttl?profiles=euro_health_dcat_ap`.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::json;
use url::Url;
use uuid::Uuid;

#[derive(Debug, Default)]
struct Inner {
    /// id → Turtle, sorted by id as `sort=id asc` asks.
    datasets: BTreeMap<Uuid, String>,
    /// Ids that are listed but whose Turtle answers with an error.
    broken: BTreeSet<Uuid>,
    listing_fails: bool,
    /// Added to the announced count, as if datasets appeared while the listing was read.
    count_drift: usize,
}

#[derive(Clone)]
pub struct FakeCkan {
    pub addr: SocketAddr,
    inner: Arc<Mutex<Inner>>,
}

impl FakeCkan {
    pub async fn start() -> Self {
        let inner = Arc::new(Mutex::new(Inner::default()));
        let router = Router::new()
            .route("/api/3/action/package_search", get(package_search))
            .route("/dataset/{file}", get(dataset))
            .with_state(inner.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await });
        Self { addr, inner }
    }

    pub fn base_url(&self) -> Url {
        Url::parse(&format!("http://{}", self.addr)).unwrap()
    }

    pub fn put(&self, id: Uuid, turtle: &str) {
        self.inner
            .lock()
            .unwrap()
            .datasets
            .insert(id, turtle.to_owned());
    }

    pub fn remove(&self, id: Uuid) {
        self.inner.lock().unwrap().datasets.remove(&id);
    }

    pub fn break_dataset(&self, id: Uuid) {
        self.inner.lock().unwrap().broken.insert(id);
    }

    pub fn set_listing_fails(&self, fails: bool) {
        self.inner.lock().unwrap().listing_fails = fails;
    }

    pub fn set_count_drift(&self, drift: usize) {
        self.inner.lock().unwrap().count_drift = drift;
    }
}

type Shared = State<Arc<Mutex<Inner>>>;

async fn package_search(
    State(inner): Shared,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let inner = inner.lock().unwrap();
    if inner.listing_fails {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let param = |name: &str| params.get(name).map(String::as_str);
    if param("fq") != Some("dataset_type:dataset")
        || param("fl") != Some("id")
        || param("sort") != Some("id asc")
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let rows: usize = param("rows").unwrap().parse().unwrap();
    let start: usize = param("start").unwrap().parse().unwrap();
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
    if params.get("profiles").map(String::as_str) != Some("euro_health_dcat_ap") {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Some(id) = file
        .strip_suffix(".ttl")
        .and_then(|id| id.parse::<Uuid>().ok())
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let inner = inner.lock().unwrap();
    if inner.broken.contains(&id) {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    inner.datasets.get(&id).map_or_else(
        || StatusCode::NOT_FOUND.into_response(),
        |turtle| ([("content-type", "text/turtle")], turtle.clone()).into_response(),
    )
}
