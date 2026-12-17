//! Which browser calls the API accepts: only the client's own origin, with its session cookie.
//!
//! The client and the server are on different origins, so the browser asks (a preflight) before it
//! sends anything but a simple request, and refuses the call unless every header and method it
//! wants to send is listed here. A header the client starts sending that is not listed fails in the
//! browser alone, with nothing in the server's log, which is why the list is held by a test.

use axum::http::{
    HeaderValue, Method,
    header::{CONTENT_TYPE, IF_MATCH},
};
use tower_http::cors::CorsLayer;

/// The layer that lets the client at `client_origin` call the API.
///
/// # Errors
///
/// When `client_origin` is not a valid header value.
pub fn cors_layer(
    client_origin: &str,
) -> Result<CorsLayer, axum::http::header::InvalidHeaderValue> {
    Ok(CorsLayer::new()
        .allow_origin(HeaderValue::from_str(client_origin)?)
        .allow_credentials(true)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE])
        // `If-Match` names the version a change to a product or project starts from.
        .allow_headers([CONTENT_TYPE, IF_MATCH]))
}
