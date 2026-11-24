//! The audit tables against a real Postgres (see `support` for when these run).

#![allow(clippy::expect_used)]

mod support;

use fair_data_point_server::audit::{self, AuditAction, Change, RecordKind};
use support::{database, principal};
use uuid::Uuid;

fn a_change() -> Change {
    Change::new(
        AuditAction::ResourceUpdated,
        RecordKind::Resource,
        Uuid::new_v4(),
        Some("A dataset".to_owned()),
    )
    .with_changed_fields(vec!["http://purl.org/dc/terms/title".to_owned()])
}

#[tokio::test]
async fn recording_a_change_writes_one_entry_and_one_user() {
    let Some(db) = database().await else {
        return;
    };
    let alice = principal("alice-sub", "alice", &[]);
    let change = a_change();

    let mut tx = db.pool.begin().await.expect("begin");
    audit::record(&mut tx, &alice, &change)
        .await
        .expect("record");
    tx.commit().await.expect("commit");

    let users: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT subject, display_name FROM users")
            .fetch_all(&db.pool)
            .await
            .expect("users");
    assert_eq!(users, [("alice-sub".to_owned(), Some("alice".to_owned()))]);
    let entries: Vec<(String, String, String, Uuid, Vec<String>)> = sqlx::query_as(
        "SELECT action, outcome, record_kind, record_id, changed_fields FROM audit_entries",
    )
    .fetch_all(&db.pool)
    .await
    .expect("entries");
    assert_eq!(
        entries,
        [(
            "resource_updated".to_owned(),
            "done".to_owned(),
            "resource".to_owned(),
            change.record_id,
            change.changed_fields.clone(),
        )]
    );
    db.drop().await;
}

#[tokio::test]
async fn a_renamed_person_keeps_one_user_row() {
    let Some(db) = database().await else {
        return;
    };
    for name in ["old", "new"] {
        let mut tx = db.pool.begin().await.expect("begin");
        audit::record(&mut tx, &principal("same-sub", name, &[]), &a_change())
            .await
            .expect("record");
        tx.commit().await.expect("commit");
    }

    let users: Vec<Option<String>> = sqlx::query_scalar("SELECT display_name FROM users")
        .fetch_all(&db.pool)
        .await
        .expect("users");
    assert_eq!(users, [Some("new".to_owned())]);
    let entries: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_entries")
        .fetch_one(&db.pool)
        .await
        .expect("count");
    assert_eq!(entries, 2);
    db.drop().await;
}

#[tokio::test]
async fn a_rolled_back_change_leaves_no_entry() {
    let Some(db) = database().await else {
        return;
    };
    let mut tx = db.pool.begin().await.expect("begin");
    audit::record(&mut tx, &principal("s", "n", &[]), &a_change())
        .await
        .expect("record");
    tx.rollback().await.expect("rollback");

    let entries: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_entries")
        .fetch_one(&db.pool)
        .await
        .expect("count");
    assert_eq!(entries, 0);
    db.drop().await;
}

#[tokio::test]
async fn purging_removes_old_entries_and_unreferenced_people() {
    let Some(db) = database().await else {
        return;
    };
    for who in ["old-sub", "new-sub"] {
        let mut tx = db.pool.begin().await.expect("begin");
        audit::record(&mut tx, &principal(who, who, &[]), &a_change())
            .await
            .expect("record");
        tx.commit().await.expect("commit");
    }
    // Entries are append-only, so the old one is aged by moving the trigger aside for a moment.
    sqlx::query("ALTER TABLE audit_entries DISABLE TRIGGER audit_entries_no_update")
        .execute(&db.pool)
        .await
        .expect("disable the trigger");
    sqlx::query(
        "UPDATE audit_entries SET occurred_at = now() - interval '400 days' \
         WHERE user_id = (SELECT id FROM users WHERE subject = 'old-sub')",
    )
    .execute(&db.pool)
    .await
    .expect("age the old entry");
    sqlx::query("ALTER TABLE audit_entries ENABLE TRIGGER audit_entries_no_update")
        .execute(&db.pool)
        .await
        .expect("enable the trigger");

    let purged = audit::purge(&db.pool, audit::retention_cutoff(chrono::Utc::now(), 365))
        .await
        .expect("purge");

    assert_eq!((purged.entries, purged.users), (1, 1));
    let left: Vec<String> = sqlx::query_scalar("SELECT subject FROM users")
        .fetch_all(&db.pool)
        .await
        .expect("users");
    assert_eq!(left, ["new-sub"]);
    db.drop().await;
}

#[tokio::test]
async fn entries_cannot_be_updated() {
    let Some(db) = database().await else {
        return;
    };
    let mut tx = db.pool.begin().await.expect("begin");
    audit::record(&mut tx, &principal("s", "n", &[]), &a_change())
        .await
        .expect("record");
    tx.commit().await.expect("commit");

    let error = sqlx::query("UPDATE audit_entries SET record_name = 'changed'")
        .execute(&db.pool)
        .await
        .expect_err("an update is refused");
    assert!(error.to_string().contains("append-only"), "{error}");
    db.drop().await;
}
