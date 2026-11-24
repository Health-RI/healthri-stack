//! A real Postgres for the tests that need one, when `FDP_TEST_DATABASE_URL` points at one (for
//! example the docker-compose database: `postgres://fdp:fdp@localhost:5432/fair_data_point`).
//! Without it those tests return early, since CI's checks run without a database. Each test works
//! in a schema of its own, migrated from scratch, and drops it afterwards. The same pattern as
//! `ncp-sync-server/tests/pg_store.rs`.

// Each test binary uses its own part of this module, so the rest is unused there.
#![allow(dead_code)]

use std::collections::HashSet;

use auth_core::Principal;
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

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
