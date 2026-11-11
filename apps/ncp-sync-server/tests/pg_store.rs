//! `PgStore` against a real Postgres, when `NCP_SYNC_TEST_DATABASE_URL` points at one (for
//! example the docker-compose database: `postgres://ncp_sync:ncp_sync@localhost:5432/ncp_sync`).
//! Skipped otherwise, since CI's checks run without a database. Each test works in a schema of
//! its own and drops it afterwards.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::time::Duration;

use chrono::Utc;
use ncp_sync_server::dispatcher::Dispatcher;
use ncp_sync_server::piveau::Piveau;
use ncp_sync_server::store::{Event, Op, Outcome, Pending, PgStore, Record, Status, Store};
use ncp_sync_server::sync::{Engine, Settings};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use support::fake_dispatcher::{self, FakeDispatcher};
use support::fake_piveau::{CATALOGUE, FakePiveau, new_id};

const DATABASE_URL_VAR: &str = "NCP_SYNC_TEST_DATABASE_URL";

/// A pool on a fresh, migrated schema, or `None` when no database is configured.
async fn database() -> Option<(PgPool, PgPool, String)> {
    let Ok(url) = std::env::var(DATABASE_URL_VAR) else {
        eprintln!("{DATABASE_URL_VAR} not set; skipping");
        return None;
    };
    let admin = PgPool::connect(&url).await.unwrap();
    let schema = format!("test_{}", uuid::Uuid::new_v4().simple());
    // The schema name is built here from a UUID, never from input.
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
        .execute(&admin)
        .await
        .unwrap();
    let options: PgConnectOptions = url.parse().unwrap();
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect_with(options.options([("search_path", schema.as_str())]))
        .await
        .unwrap();
    sqlx::migrate!("./migrations").run(&pool).await.unwrap();
    Some((admin, pool, schema))
}

async fn drop_schema(admin: &PgPool, pool: PgPool, schema: &str) {
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(admin)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_record_with_a_pending_submission_round_trips() {
    let Some((admin, pool, schema)) = database().await else {
        return;
    };
    let store = PgStore::new(pool.clone());
    let id = new_id();
    let mut record = Record::new(id.clone(), Utc::now());
    record.status = Status::Synced;
    record.ncp_object_id = Some("object-1".to_owned());
    record.synced_hash = Some("sha256:a".to_owned());
    record.pending = Some(Pending {
        op: Op::Update,
        hash: Some("sha256:b".to_owned()),
        database_id: Some("db-1".to_owned()),
        since: Utc::now(),
    });
    record.updated_at = record.pending.as_ref().unwrap().since;
    let event = Event {
        source_id: id.clone(),
        op: Op::Create,
        outcome: Outcome::Succeeded,
        ncp_object_id: Some("object-1".to_owned()),
        database_id: Some("db-0".to_owned()),
        correlation_id: Some("c-0".to_owned()),
        error: None,
        at: Utc::now(),
    };

    store.save(&record, Some(&event)).await.unwrap();
    record.status = Status::Failed;
    store.save(&record, None).await.unwrap();

    let stored = store.records().await.unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0].status, Status::Failed);
    assert_eq!(
        stored[0].pending.as_ref().unwrap().database_id.as_deref(),
        Some("db-1")
    );
    assert_eq!(stored[0].ncp_object_id.as_deref(), Some("object-1"));
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_event")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(events, 1);

    drop_schema(&admin, pool, &schema).await;
}

#[tokio::test]
async fn the_schema_refuses_an_object_id_without_its_hash() {
    let Some((admin, pool, schema)) = database().await else {
        return;
    };
    let store = PgStore::new(pool.clone());
    let mut record = Record::new(new_id(), Utc::now());
    record.ncp_object_id = Some("object-1".to_owned());

    assert!(store.save(&record, None).await.is_err());

    drop_schema(&admin, pool, &schema).await;
}

#[tokio::test]
async fn only_one_run_holds_the_lock() {
    let Some((admin, pool, schema)) = database().await else {
        return;
    };
    let store = PgStore::new(pool.clone());

    let lock = store.try_lock().await.unwrap().unwrap();
    assert!(store.try_lock().await.unwrap().is_none());
    lock.release().await.unwrap();
    let again = store.try_lock().await.unwrap().unwrap();
    again.release().await.unwrap();

    drop_schema(&admin, pool, &schema).await;
}

#[tokio::test]
async fn a_dataset_lifecycle_runs_on_postgres() {
    let Some((admin, pool, schema)) = database().await else {
        return;
    };
    let source = FakePiveau::start().await;
    let ncp = FakeDispatcher::start().await;
    let timeout = Duration::from_secs(5);
    let store = PgStore::new(pool.clone());
    let engine = Engine::new(
        Piveau::new(source.base_url(), vec![CATALOGUE.to_owned()], timeout).unwrap(),
        Dispatcher::new(ncp.base_url(), fake_dispatcher::API_KEY, timeout).unwrap(),
        store.clone(),
        Settings {
            pending_timeout: Duration::from_secs(3600),
            max_deletes_per_run: 10,
        },
    );
    let id = new_id();
    let settle = async || {
        for _ in 0..10 {
            engine.run().await.unwrap();
        }
    };

    source.put(
        &id,
        r#"<https://example.org/d> <http://purl.org/dc/terms/title> "1" ."#,
    );
    settle().await;
    assert_eq!(ncp.datasets().len(), 1);
    source.put(
        &id,
        r#"<https://example.org/d> <http://purl.org/dc/terms/title> "2" ."#,
    );
    settle().await;
    source.remove(&id);
    settle().await;

    assert!(ncp.datasets().is_empty());
    let records = store.records().await.unwrap();
    assert_eq!(records[0].status, Status::Deleted);
    let outcomes: Vec<(String, String)> =
        sqlx::query_as("SELECT op, outcome FROM sync_event ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    let succeeded = "succeeded".to_owned();
    assert_eq!(
        outcomes,
        vec![
            ("create".to_owned(), succeeded.clone()),
            ("update".to_owned(), succeeded.clone()),
            ("delete".to_owned(), succeeded),
        ]
    );

    drop_schema(&admin, pool, &schema).await;
}
