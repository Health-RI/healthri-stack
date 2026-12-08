//! Makes every error this server sends the same shape: JSON, `{ "error": "<what went wrong>" }`.
//!
//! The handlers' own errors already are (see [`crate::error::AppError`]). The ones that are not
//! come from the framework before a handler runs: a query string or path that does not parse, a
//! body that is too large, a route that does not exist, a method that is not allowed, a missing or
//! invalid token. They carry a plain-text message, or none, and a client that expects JSON from an
//! API has to special-case them. This layer rewrites them, keeping the status and headers.
//!
//! A response that already says it is JSON is left alone, so a validation report (a `422` with a
//! structured body) keeps its shape.

use axum::body::{Body, to_bytes};
use axum::extract::Request;
use axum::http::HeaderValue;
use axum::http::header::{CONTENT_LENGTH, CONTENT_TYPE};
use axum::middleware::Next;
use axum::response::Response;
use serde::Serialize;

/// The most of a plain-text error that is read and passed on; anything longer is cut.
const MAX_MESSAGE_BYTES: usize = 4096;

const JSON: &str = "application/json";

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

fn is_json(response: &Response) -> bool {
    response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            let media_type = value.split(';').next().unwrap_or("").trim();
            media_type == JSON || media_type.ends_with("+json")
        })
}

/// The message to send: what the framework said, or the status's own name when it said nothing.
fn message(text: &str, response: &Response) -> String {
    let text = text.trim();
    if text.is_empty() {
        response
            .status()
            .canonical_reason()
            .unwrap_or("request failed")
            .to_lowercase()
    } else {
        text.to_owned()
    }
}

/// The layer: wraps every route, and rewrites an error response that is not JSON into one.
pub async fn json_errors(request: Request, next: Next) -> Response {
    let response = next.run(request).await;
    let status = response.status();
    if !(status.is_client_error() || status.is_server_error()) || is_json(&response) {
        return response;
    }

    let (mut parts, body) = response.into_parts();
    let bytes = to_bytes(body, MAX_MESSAGE_BYTES).await.unwrap_or_default();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let error = message(&text, &Response::from_parts(parts.clone(), Body::empty()));
    let body = serde_json::to_vec(&ErrorBody { error }).unwrap_or_default();

    parts
        .headers
        .insert(CONTENT_TYPE, HeaderValue::from_static(JSON));
    parts.headers.remove(CONTENT_LENGTH);
    Response::from_parts(parts, Body::from(body))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use axum::Router;
    use axum::body::{Body, to_bytes};
    use axum::extract::{Path, Query};
    use axum::http::{Method, Request, StatusCode};
    use axum::middleware::from_fn;
    use axum::response::IntoResponse;
    use axum::routing::get;
    use serde::Deserialize;
    use tower::ServiceExt;

    use super::json_errors;

    #[derive(Deserialize)]
    struct Page {
        #[allow(dead_code)] // read only to make the extractor reject a bad value
        page: u32,
    }

    async fn paged(Query(_): Query<Page>) -> &'static str {
        "ok"
    }

    async fn by_id(Path(_): Path<u32>) -> &'static str {
        "ok"
    }

    async fn report() -> impl IntoResponse {
        (
            StatusCode::UNPROCESSABLE_ENTITY,
            axum::Json(serde_json::json!({ "conforms": false })),
        )
    }

    async fn unauthorized() -> impl IntoResponse {
        (StatusCode::UNAUTHORIZED, "missing bearer token")
    }

    fn app() -> Router {
        Router::new()
            .route("/paged", get(paged))
            .route("/items/{id}", get(by_id))
            .route("/report", get(report))
            .route("/private", get(unauthorized))
            .layer(from_fn(json_errors))
    }

    async fn call(method: Method, uri: &str) -> (StatusCode, Option<String>, serde_json::Value) {
        let response = app()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(uri)
                    .body(Body::empty())
                    .expect("a request"),
            )
            .await
            .expect("a response");
        let status = response.status();
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("a body");
        let body = serde_json::from_slice(&bytes).expect("every error body is JSON");
        (status, content_type, body)
    }

    #[tokio::test]
    async fn a_query_that_does_not_parse_is_a_json_error() {
        let (status, content_type, body) = call(Method::GET, "/paged?page=abc").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(content_type.as_deref(), Some("application/json"));
        assert!(body["error"].as_str().is_some_and(|text| !text.is_empty()));
    }

    #[tokio::test]
    async fn a_path_that_does_not_parse_is_a_json_error() {
        let (status, _, body) = call(Method::GET, "/items/not-a-number").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(body["error"].is_string());
    }

    #[tokio::test]
    async fn an_unknown_route_says_not_found() {
        let (status, _, body) = call(Method::GET, "/nothing-here").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["error"], "not found");
    }

    #[tokio::test]
    async fn a_method_that_is_not_allowed_says_so() {
        let (status, _, body) = call(Method::DELETE, "/paged").await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(body["error"], "method not allowed");
    }

    #[tokio::test]
    async fn a_plain_text_refusal_keeps_its_message() {
        let (status, _, body) = call(Method::GET, "/private").await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["error"], "missing bearer token");
    }

    #[tokio::test]
    async fn a_json_error_body_is_left_as_it_was() {
        let (status, _, body) = call(Method::GET, "/report").await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body, serde_json::json!({ "conforms": false }));
    }

    #[tokio::test]
    async fn a_success_is_not_touched() {
        let response = app()
            .oneshot(
                Request::builder()
                    .uri("/paged?page=1")
                    .body(Body::empty())
                    .expect("a request"),
            )
            .await
            .expect("a response");
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("a body");
        assert_eq!(&bytes[..], b"ok");
    }
}
