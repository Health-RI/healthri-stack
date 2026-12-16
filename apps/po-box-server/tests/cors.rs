//! What the browser is told before it calls the API from the client's origin.

// A failed unwrap is the failed assertion in a test.
#![allow(clippy::unwrap_used)]

use axum::{Router, routing::get};
use po_box_server::cors::cors_layer;

const CLIENT: &str = "http://localhost:4204";

/// Sends the preflight the browser sends before `method` with `header`, and answers the server's
/// `access-control-allow-headers`, or `None` when the preflight was refused.
async fn preflight(origin: &str, method: &str, header: &str) -> Option<String> {
    let app = Router::new()
        .route("/x", get(|| async {}))
        .layer(cors_layer(CLIENT).unwrap());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let response = reqwest::Client::new()
        .request(reqwest::Method::OPTIONS, format!("http://{address}/x"))
        .header("origin", origin)
        .header("access-control-request-method", method)
        .header("access-control-request-headers", header)
        .send()
        .await
        .unwrap();
    response
        .headers()
        .get("access-control-allow-headers")
        .map(|value| value.to_str().unwrap().to_owned())
}

#[tokio::test]
async fn the_client_may_send_if_match_with_a_change_to_a_product() {
    let allowed = preflight(CLIENT, "PUT", "if-match,content-type")
        .await
        .unwrap();

    assert!(allowed.contains("if-match"), "{allowed}");
    assert!(allowed.contains("content-type"), "{allowed}");
}

#[tokio::test]
async fn a_header_nothing_in_the_client_sends_is_not_allowed() {
    let allowed = preflight(CLIENT, "PUT", "x-surprise").await;

    assert!(!allowed.is_some_and(|headers| headers.contains("x-surprise")));
}
