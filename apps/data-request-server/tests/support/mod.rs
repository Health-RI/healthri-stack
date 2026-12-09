//! A stand-in for a Metadata Point's public SPARQL endpoint, for tests of the dataset lookup.
//!
//! It answers the one query shape `MetadataPointSparqlCatalog` sends, from a fixed list of datasets, in the
//! SPARQL 1.1 JSON results format a real endpoint uses. Two more routes misbehave on purpose: one
//! redirects and one answers with far too much.

#![allow(dead_code)]
// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;

use axum::Router;
use axum::extract::{Query, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::get;
use serde_json::json;
use url::Url;

pub const SPARQL_JSON: &str = "application/sparql-results+json";

type Datasets = Arc<HashMap<String, Option<String>>>;

pub struct StubMetadataPoint {
    pub addr: SocketAddr,
}

impl StubMetadataPoint {
    /// `datasets` maps an IRI to its title, if it has one.
    pub async fn start(datasets: &[(&str, Option<&str>)]) -> Self {
        let known: Datasets = Arc::new(
            datasets
                .iter()
                .map(|(iri, title)| ((*iri).to_owned(), title.map(str::to_owned)))
                .collect(),
        );
        let router = Router::new()
            .route("/sparql", get(sparql))
            .route(
                "/redirect",
                get(|| async { Redirect::temporary("/sparql") }),
            )
            .route("/huge", get(huge))
            .with_state(known);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await });
        Self { addr }
    }

    pub fn endpoint(&self) -> Url {
        self.url("/sparql")
    }

    pub fn url(&self, path: &str) -> Url {
        Url::parse(&format!("http://{}{path}", self.addr)).unwrap()
    }
}

/// An endpoint nothing listens on.
pub fn unreachable_endpoint() -> Url {
    let unused = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = unused.local_addr().unwrap().port();
    drop(unused);
    Url::parse(&format!("http://127.0.0.1:{port}/sparql")).unwrap()
}

async fn sparql(
    State(known): State<Datasets>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let query = params.get("query").cloned().unwrap_or_default();
    // The dataset is the first `<...>` after the opening brace of the one query shape sent.
    let iri = query
        .split_once("{ <")
        .and_then(|(_, rest)| rest.split_once('>'))
        .map(|(iri, _)| iri.to_owned())
        .unwrap_or_default();
    let bindings = match known.get(&iri) {
        None => json!([]),
        Some(Some(title)) => json!([{ "title": { "type": "literal", "value": title } }]),
        Some(None) => json!([{}]),
    };
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, SPARQL_JSON)],
        json!({ "head": { "vars": ["title"] }, "results": { "bindings": bindings } }).to_string(),
    )
        .into_response()
}

async fn huge() -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, SPARQL_JSON)],
        "x".repeat(64 * 1024),
    )
        .into_response()
}
