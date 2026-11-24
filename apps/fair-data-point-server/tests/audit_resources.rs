//! What the audit log records when records are created, edited, published and linked, driven
//! through the real router against a real Postgres (see `support` for when these run).

#![allow(clippy::expect_used)]

mod support;

use axum::http::{Method, StatusCode};
use support::{
    TURTLE, app, create_record, create_released_schema, database, dataset, entries, principal, send,
};

const TITLE: &str = "http://purl.org/dc/terms/title";

/// `(action, outcome, kind, changed_fields)` as `entries` returns it.
fn entry(action: &str, outcome: &str, fields: &[&str]) -> (String, String, String, Vec<String>) {
    (
        action.to_owned(),
        outcome.to_owned(),
        "resource".to_owned(),
        fields.iter().map(|field| (*field).to_owned()).collect(),
    )
}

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

#[tokio::test]
async fn creating_a_record_records_it() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);

    create_record(&app, &alice, dataset("urn:d:1", "First"), false).await;

    assert_eq!(
        entries(&db.pool).await,
        [entry("resource_created", "done", &[])]
    );
    db.drop().await;
}

#[tokio::test]
async fn creating_a_draft_records_a_draft() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);

    create_record(&app, &alice, dataset("urn:d:1", "First"), true).await;

    assert_eq!(
        entries(&db.pool).await,
        [entry("resource_draft_created", "done", &[])]
    );
    db.drop().await;
}

#[tokio::test]
async fn an_edit_records_the_fields_it_changed() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);
    let id = create_record(&app, &alice, dataset("urn:d:1", "First"), false).await;

    let (status, body) = send(
        &app,
        Method::PUT,
        &format!("/api/resources/{id}"),
        Some(&alice),
        Some((TURTLE, dataset("urn:d:1", "Renamed"))),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    assert_eq!(
        entries(&db.pool).await[1],
        entry("resource_updated", "done", &[TITLE])
    );
    db.drop().await;
}

#[tokio::test]
async fn an_edit_that_changes_no_field_still_records_an_update() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);
    let id = create_record(&app, &alice, dataset("urn:d:1", "First"), false).await;

    let (status, body) = send(
        &app,
        Method::PUT,
        &format!("/api/resources/{id}"),
        Some(&alice),
        Some((TURTLE, format!("{}\n\n", dataset("urn:d:1", "First")))),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    assert_eq!(
        entries(&db.pool).await[1],
        entry("resource_updated", "done", &[])
    );
    db.drop().await;
}

#[tokio::test]
async fn publishing_a_draft_records_it() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);
    let id = create_record(&app, &alice, dataset("urn:d:1", "First"), true).await;

    let (status, body) = send(
        &app,
        Method::POST,
        &format!("/api/resources/{id}/publish"),
        Some(&alice),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    assert_eq!(
        entries(&db.pool).await[1],
        entry("resource_published", "done", &[])
    );
    db.drop().await;
}

#[tokio::test]
async fn linking_and_unlinking_a_schema_records_both() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let curator = principal("curator-sub", "curator", &["schema-curator"]);
    let alice = principal("alice-sub", "alice", &[]);
    let schema = create_released_schema(&app, &curator, "Datasets").await;
    let id = create_record(&app, &alice, dataset("urn:d:1", "First"), false).await;
    let link = format!("/api/resources/{id}/schema-links/{schema}");

    let (status, body) = send(&app, Method::POST, &link, Some(&alice), None).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let (status, body) = send(&app, Method::DELETE, &link, Some(&alice), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    let resource_entries: Vec<_> = entries(&db.pool)
        .await
        .into_iter()
        .filter(|(_, _, kind, _)| kind == "resource")
        .collect();
    assert_eq!(
        resource_entries,
        [
            entry("resource_created", "done", &[]),
            entry("resource_schema_linked", "done", &[]),
            entry("resource_schema_unlinked", "done", &[]),
        ]
    );
    db.drop().await;
}

#[tokio::test]
async fn a_rejected_update_writes_no_entry() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);
    create_record(&app, &alice, dataset("urn:d:1", "First"), false).await;
    let second = create_record(&app, &alice, dataset("urn:d:2", "Second"), false).await;

    // Describing the node the first record already describes is refused with a conflict.
    let (status, body) = send(
        &app,
        Method::PUT,
        &format!("/api/resources/{second}"),
        Some(&alice),
        Some((TURTLE, dataset("urn:d:1", "Second"))),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");

    assert_eq!(
        entries(&db.pool).await,
        [
            entry("resource_created", "done", &[]),
            entry("resource_created", "done", &[]),
        ]
    );
    db.drop().await;
}

#[tokio::test]
async fn someone_else_editing_a_record_is_recorded_as_refused() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);
    let bob = principal("bob-sub", "bob", &[]);
    let id = create_record(&app, &alice, dataset("urn:d:1", "First"), false).await;

    let (status, body) = send(
        &app,
        Method::PUT,
        &format!("/api/resources/{id}"),
        Some(&bob),
        Some((TURTLE, dataset("urn:d:1", "Taken over"))),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    assert_eq!(
        entries(&db.pool).await[1],
        entry("resource_updated", "refused", &[])
    );
    let title: Option<String> = sqlx::query_scalar("SELECT title FROM resources WHERE id = $1")
        .bind(id)
        .fetch_one(&db.pool)
        .await
        .expect("the record");
    assert_eq!(title.as_deref(), Some("First"));
    db.drop().await;
}

#[tokio::test]
async fn an_anonymous_write_records_nothing() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());

    let (status, _) = send(
        &app,
        Method::POST,
        "/api/resources",
        None,
        Some((TURTLE, dataset("urn:d:1", "First"))),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    assert!(entries(&db.pool).await.is_empty());
    db.drop().await;
}

#[tokio::test]
async fn a_refusal_is_recorded_without_needing_a_second_connection() {
    let Some(db) = database().await else {
        return;
    };
    let alice = principal("alice-sub", "alice", &[]);
    let bob = principal("bob-sub", "bob", &[]);
    let draft = create_record(
        &app(db.pool.clone()),
        &alice,
        dataset("urn:d:1", "First"),
        true,
    )
    .await;
    // One connection: a refusal that still held the change's transaction while recording itself
    // would wait for a second connection that never comes, and lose the entry.
    let narrow = app(db.one_connection_pool().await);

    let (status, _) = send(
        &narrow,
        Method::PUT,
        &format!("/api/resources/{draft}"),
        Some(&bob),
        Some((TURTLE, dataset("urn:d:1", "Taken over"))),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = send(
        &narrow,
        Method::POST,
        &format!("/api/resources/{draft}/publish"),
        Some(&bob),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let entries = entries(&db.pool).await;
    assert_eq!(entries[1], entry("resource_updated", "refused", &[]));
    assert_eq!(entries[2], entry("resource_published", "refused", &[]));
    db.drop().await;
}

#[tokio::test]
async fn an_edit_that_drops_a_schema_link_records_the_unlink() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let curator = principal("curator-sub", "curator", &["schema-curator"]);
    let alice = principal("alice-sub", "alice", &[]);
    let schema = create_released_schema(&app, &curator, "Datasets").await;
    let id = create_record(&app, &alice, dataset("urn:d:1", "First"), false).await;
    let (status, body) = send(
        &app,
        Method::POST,
        &format!("/api/resources/{id}/schema-links/{schema}"),
        Some(&alice),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    // An explicitly empty `schema_ids` replaces the linked set with none.
    let (status, body) = send(
        &app,
        Method::PUT,
        &format!("/api/resources/{id}?schema_ids="),
        Some(&alice),
        Some((TURTLE, dataset("urn:d:1", "First"))),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    let resource_entries: Vec<_> = entries(&db.pool)
        .await
        .into_iter()
        .filter(|(_, _, kind, _)| kind == "resource")
        .collect();
    assert_eq!(
        resource_entries[2..],
        [
            entry("resource_updated", "done", &[]),
            entry("resource_schema_unlinked", "done", &[]),
        ]
    );
    db.drop().await;
}
