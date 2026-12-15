//! A Postgres database made for one test, with the server's migrations applied, and dropped again
//! after. Shared by the test binaries that run against a real database.
//!
//! It needs a Postgres it may create databases on: `DATABASE_URL`, an account that can create
//! databases (such as the local `postgres` one).

// Each test binary uses a different part of this.
#![allow(dead_code)]
// A failed expectation is how a test fails.
#![allow(clippy::expect_used)]

use std::str::FromStr;

use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgPoolOptions},
};
use uuid::Uuid;

pub struct TestDatabase {
    pub pool: PgPool,
    admin: PgPool,
    name: String,
}

impl TestDatabase {
    /// Runs `check` against a fresh database and drops the database afterwards, also when the
    /// check fails: it runs in its own task so that its panic is caught, the database is dropped,
    /// and only then is the panic raised again for the test to fail with. Otherwise every red run
    /// would leave a `po_box_test_*` database behind on the shared server.
    pub async fn run<F, Fut>(check: F)
    where
        F: FnOnce(PgPool) -> Fut,
        Fut: std::future::Future<Output = ()> + Send + 'static,
    {
        let database = Self::create().await;
        let outcome = tokio::spawn(check(database.pool.clone())).await;
        database.drop().await;
        if let Err(error) = outcome {
            std::panic::resume_unwind(error.into_panic());
        }
    }

    pub async fn create() -> Self {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for this test");
        let options = PgConnectOptions::from_str(&url).expect("a valid DATABASE_URL");
        let admin = PgPoolOptions::new()
            .max_connections(1)
            .connect_with(options.clone())
            .await
            .expect("connect to Postgres");
        let name = format!("po_box_test_{}", Uuid::new_v4().simple());
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE DATABASE {name}")))
            .execute(&admin)
            .await
            .expect("create a database");
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect_with(options.database(&name))
            .await
            .expect("connect to the new database");
        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .expect("apply the migrations");
        Self { pool, admin, name }
    }

    pub async fn drop(self) {
        self.pool.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP DATABASE {} WITH (FORCE)",
            self.name
        )))
        .execute(&self.admin)
        .await
        .expect("drop the database");
    }
}
