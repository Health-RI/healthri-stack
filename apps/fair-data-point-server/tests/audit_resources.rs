//! What the audit log records when records are created, edited, published and linked, driven
//! through the real router against a real Postgres (see `support` for when these run).

#![allow(clippy::expect_used)]

mod support;

use axum::http::{Method, StatusCode};
use support::{app, database, principal, send};

#[tokio::test]
async fn the_harness_serves_me() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);

    let (status, body) = send(&app, Method::GET, "/api/me", Some(&alice), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains("alice-sub"), "{body}");

    let (status, _) = send(&app, Method::GET, "/api/me", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    db.drop().await;
}
