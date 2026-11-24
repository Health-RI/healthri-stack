//! What the audit log records when schemas are created, drafted, discarded and released, driven
//! through the real router against a real Postgres (see `support` for when these run).

#![allow(clippy::expect_used)]

mod support;

use axum::http::{Method, StatusCode};
use sqlx::PgPool;
use support::{
    DATASET_SHACL, JSON, app, create_released_schema, database, entries, principal, send,
};

/// The schema entries so far, oldest first, as `(action, outcome, changed_fields)`.
async fn schema_entries(pool: &PgPool) -> Vec<(String, String, Vec<String>)> {
    entries(pool)
        .await
        .into_iter()
        .filter(|(_, _, kind, _)| kind == "schema")
        .map(|(action, outcome, _, fields)| (action, outcome, fields))
        .collect()
}

fn entry(action: &str, outcome: &str, fields: &[&str]) -> (String, String, Vec<String>) {
    (
        action.to_owned(),
        outcome.to_owned(),
        fields.iter().map(|field| (*field).to_owned()).collect(),
    )
}

fn draft(label: &str) -> String {
    serde_json::json!({ "label": label, "shacl_document": DATASET_SHACL }).to_string()
}

#[tokio::test]
async fn creating_a_schema_records_it_by_its_label() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let curator = principal("curator-sub", "curator", &["schema-curator"]);

    let (status, body) = send(
        &app,
        Method::POST,
        "/api/metadata-schemas",
        Some(&curator),
        Some((JSON, draft("Datasets"))),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    assert_eq!(
        schema_entries(&db.pool).await,
        [entry("schema_created", "done", &[])]
    );
    let name: Option<String> = sqlx::query_scalar("SELECT record_name FROM audit_entries")
        .fetch_one(&db.pool)
        .await
        .expect("the entry");
    assert_eq!(name.as_deref(), Some("Datasets"));
    db.drop().await;
}

#[tokio::test]
async fn releasing_then_drafting_editing_and_discarding_are_each_recorded() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let curator = principal("curator-sub", "curator", &["schema-curator"]);
    let schema = create_released_schema(&app, &curator, "Datasets").await;
    let draft_path = format!("/api/metadata-schemas/{schema}/draft");

    let (status, body) = send(
        &app,
        Method::POST,
        &draft_path,
        Some(&curator),
        Some((JSON, draft("Datasets"))),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let (status, body) = send(
        &app,
        Method::PUT,
        &draft_path,
        Some(&curator),
        Some((JSON, draft("Datasets, renamed"))),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, body) = send(&app, Method::DELETE, &draft_path, Some(&curator), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    assert_eq!(
        schema_entries(&db.pool).await,
        [
            entry("schema_created", "done", &[]),
            entry("schema_version_released", "done", &[]),
            entry("schema_draft_created", "done", &[]),
            entry("schema_draft_updated", "done", &["label"]),
            entry("schema_draft_discarded", "done", &[]),
        ]
    );
    db.drop().await;
}

#[tokio::test]
async fn a_non_curator_creating_a_schema_is_recorded_as_refused() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);

    let (status, body) = send(
        &app,
        Method::POST,
        "/api/metadata-schemas",
        Some(&alice),
        Some((JSON, draft("Datasets"))),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    assert_eq!(
        schema_entries(&db.pool).await,
        [entry("schema_created", "refused", &[])]
    );
    // What a refused person sent is theirs to choose, so it is not kept as the record name.
    let name: Option<String> = sqlx::query_scalar("SELECT record_name FROM audit_entries")
        .fetch_one(&db.pool)
        .await
        .expect("the entry");
    assert_eq!(name, None);
    let schemas: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM metadata_schemas")
        .fetch_one(&db.pool)
        .await
        .expect("count");
    assert_eq!(schemas, 0);
    db.drop().await;
}

#[tokio::test]
async fn a_non_curator_releasing_is_recorded_as_refused() {
    let Some(db) = database().await else {
        return;
    };
    let app = app(db.pool.clone());
    let alice = principal("alice-sub", "alice", &[]);
    let curator = principal("curator-sub", "curator", &["schema-curator"]);
    let schema = create_released_schema(&app, &curator, "Datasets").await;

    let (status, _) = send(
        &app,
        Method::POST,
        &format!("/api/metadata-schemas/{schema}/versions"),
        Some(&alice),
        Some((JSON, serde_json::json!({ "version": "2.0.0" }).to_string())),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    assert_eq!(
        schema_entries(&db.pool).await.last(),
        Some(&entry("schema_version_released", "refused", &[]))
    );

    // Nor may a refused draft write leave the name it asked for in the log.
    let (status, _) = send(
        &app,
        Method::POST,
        &format!("/api/metadata-schemas/{schema}/draft"),
        Some(&alice),
        Some((JSON, draft("Planted name"))),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let planted: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM audit_entries WHERE record_name = 'Planted name'")
            .fetch_one(&db.pool)
            .await
            .expect("count");
    assert_eq!(planted, 0);
    db.drop().await;
}
