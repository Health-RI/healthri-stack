//! A real Postgres for the tests that need one, when `FDP_TEST_DATABASE_URL` points at one (for
//! example the docker-compose database: `postgres://fdp:fdp@localhost:5432/fair_data_point`).
//! Without it those tests return early, since CI's checks run without a database. Each test works
//! in a schema of its own, migrated from scratch, and drops it afterwards. The same pattern as
//! `ncp-sync-server/tests/pg_store.rs`.

// Each test binary uses its own part of this module, so the rest is unused there.
#![allow(dead_code)]

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use auth_core::Principal;
use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::header::CONTENT_TYPE;
use axum::http::{Method, Request, StatusCode};
use axum::middleware;
use fair_data_point_server::{About, AppState, json_errors, open_router, protected_router};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use triple_store::{QueryLimits, TripleStore};

const DATABASE_URL_VAR: &str = "FDP_TEST_DATABASE_URL";

/// A migrated schema of its own for one test.
pub struct TestDb {
    pub pool: PgPool,
    admin: PgPool,
    schema: String,
}

impl TestDb {
    /// Drops the test's schema and everything in it.
    pub async fn drop(self) {
        self.pool.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP SCHEMA {} CASCADE",
            self.schema
        )))
        .execute(&self.admin)
        .await
        .expect("drop the test schema");
    }
}

/// A fresh, migrated schema, or `None` when no database is configured.
pub async fn database() -> Option<TestDb> {
    let Ok(url) = std::env::var(DATABASE_URL_VAR) else {
        eprintln!("{DATABASE_URL_VAR} not set; skipping");
        return None;
    };
    let admin = PgPool::connect(&url)
        .await
        .expect("connect to the test database");
    let schema = format!("test_{}", uuid::Uuid::new_v4().simple());
    // The schema name is built here from a UUID, never from input.
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
        .execute(&admin)
        .await
        .expect("create the test schema");
    let options: PgConnectOptions = url.parse().expect("a valid database URL");
    // `public` stays on the path for what lives there database-wide (the `pgcrypto` extension).
    let search_path = format!("{schema},public");
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect_with(options.options([("search_path", search_path.as_str())]))
        .await
        .expect("connect to the test schema");
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("migrate the test schema");
    Some(TestDb {
        pool,
        admin,
        schema,
    })
}

/// The protected and open routes as `main.rs` serves them, over `pool` and an empty in-memory
/// triple store, without the Keycloak middleware: [`send`] puts the caller's [`Principal`] where
/// that middleware would.
pub fn app(pool: PgPool) -> Router {
    let state = AppState {
        db: pool,
        triple_store: Arc::new(TripleStore::open_in_memory().expect("an in-memory store")),
        sparql_limits: QueryLimits {
            timeout: Duration::from_secs(30),
            max_results: 100,
        },
        about: Arc::new(About {
            title: "Test FDP".to_owned(),
            description: "A FAIR Data Point for tests".to_owned(),
            publisher: "Tests".to_owned(),
        }),
    };
    let (router, _) = utoipa_axum::router::OpenApiRouter::new()
        .nest("/api", protected_router().merge(open_router()))
        .with_state(state)
        .split_for_parts();
    router.layer(middleware::from_fn(json_errors))
}

/// Sends a request as `who` (or as nobody) and returns the status and body text. `body` is the
/// content type and the text.
pub async fn send(
    app: &Router,
    method: Method,
    path: &str,
    who: Option<&Principal>,
    body: Option<(&str, String)>,
) -> (StatusCode, String) {
    let mut request = Request::builder().method(method).uri(path);
    if let Some((content_type, _)) = &body {
        request = request.header(CONTENT_TYPE, *content_type);
    }
    let mut request = request
        .body(body.map_or_else(Body::empty, |(_, text)| Body::from(text)))
        .expect("a request");
    if let Some(who) = who {
        request.extensions_mut().insert(who.clone());
    }
    let response = app.clone().oneshot(request).await.expect("a response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body");
    (
        status,
        String::from_utf8(bytes.to_vec()).expect("a UTF-8 body"),
    )
}

/// Every audit entry so far, oldest first, as `(action, outcome, record_kind, changed_fields)`.
pub async fn entries(pool: &PgPool) -> Vec<(String, String, String, Vec<String>)> {
    sqlx::query_as(
        "SELECT action, outcome, record_kind, changed_fields FROM audit_entries ORDER BY id",
    )
    .fetch_all(pool)
    .await
    .expect("read the audit entries")
}

/// A signed-in person with the given username and realm roles.
pub fn principal(subject: &str, name: &str, roles: &[&str]) -> Principal {
    Principal {
        subject: subject.to_owned(),
        email: None,
        display_name: Some(name.to_owned()),
        roles: roles
            .iter()
            .map(|role| (*role).to_owned())
            .collect::<HashSet<_>>(),
    }
}
