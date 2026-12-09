//! The public SPARQL endpoint, driven through the real router with no token: it must never make
//! the server send a request anywhere else (a `SERVICE` clause), and must say so with a `400`.
//!
//! No database is needed: the pool is lazy and these requests never touch it.

#![allow(clippy::expect_used)]

use std::net::TcpListener;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::http::{Method, Request, StatusCode};
use axum::middleware;
use metadata_point_server::{About, AppState, json_errors, public_router};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use triple_store::{QueryLimits, QueryRefusal, TripleStore};

const SPARQL_PATH: &str = "/api/search/sparql";
const SPARQL_RESULTS_JSON: &str = "application/sparql-results+json";
const SPARQL_QUERY: &str = "application/sparql-query";
const FORM_URLENCODED: &str = "application/x-www-form-urlencoded";

/// The public routes as `main.rs` serves them, over an in-memory store with one triple in it.
fn app() -> Router {
    let triple_store = TripleStore::open_in_memory().expect("an in-memory store");
    triple_store
        .load_turtle(
            "http://example.org/graphs/alice",
            r#"<http://example.org/alice> <http://example.org/name> "Alice" ."#,
        )
        .expect("load a triple");
    let state = AppState {
        db: PgPoolOptions::new().connect_lazy_with(PgConnectOptions::new()),
        triple_store: Arc::new(triple_store),
        sparql_limits: QueryLimits {
            timeout: Duration::from_secs(30),
            max_results: 100,
        },
        about: Arc::new(About {
            title: "Test Metadata Point".to_owned(),
            description: "A Metadata Point for tests".to_owned(),
            publisher: "Tests".to_owned(),
        }),
    };
    let (router, _) = utoipa_axum::router::OpenApiRouter::new()
        .nest("/api", public_router())
        .with_state(state)
        .split_for_parts();
    router.layer(middleware::from_fn(json_errors))
}

async fn send(request: Request<Body>) -> (StatusCode, String) {
    let response = app().oneshot(request).await.expect("a response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body");
    (
        status,
        String::from_utf8(bytes.to_vec()).expect("a UTF-8 body"),
    )
}

fn get(sparql: &str) -> Request<Body> {
    let query = serde_urlencoded::to_string([("query", sparql)]).expect("encode the query");
    Request::builder()
        .uri(format!("{SPARQL_PATH}?{query}"))
        .header(ACCEPT, SPARQL_RESULTS_JSON)
        .body(Body::empty())
        .expect("a request")
}

fn post(content_type: &str, body: String) -> Request<Body> {
    Request::builder()
        .method(Method::POST)
        .uri(SPARQL_PATH)
        .header(ACCEPT, SPARQL_RESULTS_JSON)
        .header(CONTENT_TYPE, content_type)
        .body(Body::from(body))
        .expect("a request")
}

fn assert_refused(status: StatusCode, body: &str, refusal: QueryRefusal) {
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let body: serde_json::Value = serde_json::from_str(body).expect("a JSON error");
    let message = body["error"].as_str().expect("an error message");
    assert!(message.contains(&refusal.to_string()), "{message}");
}

#[tokio::test]
async fn a_plain_query_is_answered() {
    let (status, body) = send(get("SELECT ?name WHERE { ?s ?p ?name }")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains("Alice"), "{body}");
}

#[tokio::test]
async fn a_federated_query_is_refused_and_nothing_is_contacted() {
    // A socket that is listening, so a request that got out would be seen.
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind a local port");
    listener
        .set_nonblocking(true)
        .expect("make the listener non-blocking");
    let endpoint = format!(
        "http://{}/sparql",
        listener.local_addr().expect("the listener's address")
    );

    for sparql in [
        format!("SELECT * WHERE {{ SERVICE <{endpoint}> {{ ?s ?p ?o }} }}"),
        format!("SELECT * WHERE {{ SERVICE SILENT <{endpoint}> {{ ?s ?p ?o }} }}"),
        format!(
            "SELECT * WHERE {{ ?s ?p ?o FILTER EXISTS {{ SERVICE <{endpoint}> {{ ?s ?p ?o }} }} }}"
        ),
    ] {
        let (status, body) = send(get(&sparql)).await;
        assert_refused(status, &body, QueryRefusal::FederatedQuery);
        assert!(!body.contains(&endpoint), "{body}");

        let (status, body) = send(post(SPARQL_QUERY, sparql.clone())).await;
        assert_refused(status, &body, QueryRefusal::FederatedQuery);

        let form = serde_urlencoded::to_string([("query", &sparql)]).expect("encode the form");
        let (status, body) = send(post(FORM_URLENCODED, form)).await;
        assert_refused(status, &body, QueryRefusal::FederatedQuery);
    }

    assert!(
        listener.accept().is_err(),
        "nothing connected to the endpoint"
    );
}

#[tokio::test]
async fn a_dataset_clause_is_refused() {
    let (status, body) = send(get(
        "SELECT * FROM <http://example.org/graphs/alice> WHERE { ?s ?p ?o }",
    ))
    .await;
    assert_refused(status, &body, QueryRefusal::DatasetClause);
}
