//! `GET /api/audit-log`: who may read it, its order, paging and filters, against a real Postgres
//! (see `support` for when these run). Entries are written straight into the tables, so each test
//! controls exactly when they happened.

#![allow(clippy::expect_used)]

mod support;

use axum::http::{Method, StatusCode};
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::PgPool;
use support::{app, create_record, database, dataset, principal, send};
use uuid::Uuid;

/// Writes an entry by the person named `name` (created on first use), at `when`.
async fn seed(pool: &PgPool, name: &str, action: &str, kind: &str, record_id: Uuid, when: &str) {
    let user_id: Uuid = sqlx::query_scalar(
        "INSERT INTO users (subject, display_name) VALUES ($1, $1) \
         ON CONFLICT (subject) DO UPDATE SET display_name = EXCLUDED.display_name RETURNING id",
    )
    .bind(name)
    .fetch_one(pool)
    .await
    .expect("a user");
    let when: DateTime<Utc> = when.parse().expect("a timestamp");
    sqlx::query(
        "INSERT INTO audit_entries (occurred_at, user_id, action, outcome, record_kind, record_id) \
         VALUES ($1, $2, $3, 'done', $4, $5)",
    )
    .bind(when)
    .bind(user_id)
    .bind(action)
    .bind(kind)
    .bind(record_id)
    .execute(pool)
    .await
    .expect("an entry");
}

/// Reads the log as an admin with `query`, returning the status and the parsed body.
async fn read(app: &axum::Router, query: &str) -> (StatusCode, Value) {
    let admin = principal("admin-sub", "admin", &["admin"]);
    let (status, body) = send(
        app,
        Method::GET,
        &format!("/api/audit-log?{query}"),
        Some(&admin),
        None,
    )
    .await;
    let json = serde_json::from_str(&body).unwrap_or(Value::Null);
    (status, json)
}

/// The `person` of each item, in order.
fn people(page: &Value) -> Vec<String> {
    page["items"]
        .as_array()
        .expect("items")
        .iter()
        .map(|item| item["person"].as_str().expect("a person").to_owned())
        .collect()
}

#[tokio::test]
async fn only_an_admin_may_read_the_log() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let curator = principal("curator-sub", "curator", &["schema-curator"]);

    let (status, _) = send(&app, Method::GET, "/api/audit-log", Some(&curator), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = send(&app, Method::GET, "/api/audit-log", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, page) = read(&app, "").await;
    assert_eq!(status, StatusCode::OK, "{page}");
    db.drop().await;
}

#[tokio::test]
async fn entries_come_newest_first_with_a_total() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let record = Uuid::new_v4();
    seed(
        &db.pool,
        "first",
        "resource_created",
        "resource",
        record,
        "2026-01-01T10:00:00Z",
    )
    .await;
    seed(
        &db.pool,
        "third",
        "resource_updated",
        "resource",
        record,
        "2026-01-03T10:00:00Z",
    )
    .await;
    seed(
        &db.pool,
        "second",
        "resource_updated",
        "resource",
        record,
        "2026-01-02T10:00:00Z",
    )
    .await;

    let (status, page) = read(&app, "page_size=2").await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(people(&page), ["third", "second"]);
    assert_eq!(page["total"], 3);
    let (_, page) = read(&app, "page_size=2&page=2").await;
    assert_eq!(people(&page), ["first"]);
    db.drop().await;
}

#[tokio::test]
async fn filters_by_person_action_kind_and_dates() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let record = Uuid::new_v4();
    seed(
        &db.pool,
        "jo",
        "resource_updated",
        "resource",
        record,
        "2026-01-05T10:00:00Z",
    )
    .await;
    seed(
        &db.pool,
        "jo",
        "schema_created",
        "schema",
        record,
        "2026-01-06T10:00:00Z",
    )
    .await;
    seed(
        &db.pool,
        "sam",
        "resource_updated",
        "resource",
        record,
        "2026-01-07T10:00:00Z",
    )
    .await;

    let (_, page) = read(&app, "person=J").await;
    assert_eq!(page["total"], 2);
    let (_, page) = read(&app, "action=resource_updated").await;
    assert_eq!(people(&page), ["sam", "jo"]);
    let (_, page) = read(&app, "record_kind=schema").await;
    assert_eq!(page["total"], 1);
    let (_, page) = read(&app, "from=2026-01-06&to=2026-01-06").await;
    assert_eq!(page["items"][0]["action"], "schema_created");
    assert_eq!(page["total"], 1);
    db.drop().await;
}

#[tokio::test]
async fn the_to_date_includes_its_whole_day() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    seed(
        &db.pool,
        "late",
        "resource_updated",
        "resource",
        Uuid::new_v4(),
        "2026-02-01T23:30:00Z",
    )
    .await;

    let (_, page) = read(&app, "to=2026-02-01").await;
    assert_eq!(page["total"], 1);
    let (_, page) = read(&app, "from=2026-02-02").await;
    assert_eq!(page["total"], 0);
    db.drop().await;
}

#[tokio::test]
async fn a_reversed_date_range_is_refused() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());

    let (status, _) = read(&app, "from=2026-02-02&to=2026-02-01").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    db.drop().await;
}

#[tokio::test]
async fn a_person_filter_matches_wildcards_literally() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let record = Uuid::new_v4();
    seed(
        &db.pool,
        "50%off",
        "resource_updated",
        "resource",
        record,
        "2026-01-01T10:00:00Z",
    )
    .await;
    seed(
        &db.pool,
        "plain",
        "resource_updated",
        "resource",
        record,
        "2026-01-02T10:00:00Z",
    )
    .await;

    let (_, page) = read(&app, "person=%25").await;
    assert_eq!(people(&page), ["50%off"]);
    db.drop().await;
}

#[tokio::test]
async fn a_deleted_record_is_marked() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);
    create_record(&app, &alice, dataset("urn:d:1", "Kept"), false).await;
    seed(
        &db.pool,
        "gone",
        "resource_updated",
        "resource",
        Uuid::new_v4(),
        "2000-01-01T00:00:00Z",
    )
    .await;

    let (_, page) = read(&app, "").await;
    let items = page["items"].as_array().expect("items");
    assert_eq!(items[0]["record_name"], "Kept");
    assert_eq!(items[0]["record_exists"], true);
    assert_eq!(items[0]["outcome"], "done");
    assert_eq!(items[1]["record_exists"], false);
    db.drop().await;
}
