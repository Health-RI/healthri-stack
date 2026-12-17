//! The products and projects in Postgres: the real [`CatalogRepository`], and the connection the
//! server opens at start-up (which also brings the schema up to date).
//!
//! One row per product or project, the entry kept whole in a `jsonb` column (see
//! `migrations/0001_catalog_entries.sql`). Queries are plain runtime-checked SQL, as in the other
//! servers; nothing here needs the database at compile time.

use anyhow::Context;
use atlassian_oauth::Secret;
use serde_json::Value;
use sqlx::{PgPool, Row, postgres::PgPoolOptions};

use crate::{
    catalog_repository::{CatalogRepository, CatalogRow, RepositoryError, RepositoryFuture},
    products::ProductKind,
};

/// How the `kind` column spells each kind. The table's `CHECK` allows exactly these.
const KIND_PRODUCT: &str = "product";
const KIND_PROJECT: &str = "project";

/// Connections kept open. PO Box is one small server and a handful of people; the number is a
/// ceiling for bursts, not a tuning knob, so it is a constant and not configuration.
const MAX_CONNECTIONS: u32 = 5;

/// Connects to the database at `url` and brings its schema up to date.
///
/// # Errors
///
/// When the database cannot be reached or a migration fails. The server refuses to start: it has
/// nothing to show without its products.
pub async fn connect(url: &Secret) -> anyhow::Result<PgPool> {
    let pool = PgPoolOptions::new()
        .max_connections(MAX_CONNECTIONS)
        .connect(url.expose())
        .await
        .context("could not connect to the database named by DATABASE_URL")?;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .context("could not bring the database schema up to date")?;
    Ok(pool)
}

#[derive(Debug, Clone)]
pub struct PgCatalogRepository {
    pool: PgPool,
}

impl PgCatalogRepository {
    #[must_use]
    pub const fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

const fn kind_name(kind: ProductKind) -> &'static str {
    match kind {
        ProductKind::Product => KIND_PRODUCT,
        ProductKind::Project => KIND_PROJECT,
    }
}

fn kind_from_name(name: &str) -> Result<ProductKind, RepositoryError> {
    match name {
        KIND_PRODUCT => Ok(ProductKind::Product),
        KIND_PROJECT => Ok(ProductKind::Project),
        other => Err(RepositoryError::Unreadable(format!(
            "unknown kind {other:?}"
        ))),
    }
}

fn unavailable(error: sqlx::Error) -> RepositoryError {
    RepositoryError::Unavailable(Box::new(error))
}

impl CatalogRepository for PgCatalogRepository {
    fn rows(&self) -> RepositoryFuture<'_, Vec<CatalogRow>> {
        Box::pin(async move {
            let rows = sqlx::query(
                "SELECT id, kind, position, entry FROM catalog_entries ORDER BY position",
            )
            .fetch_all(&self.pool)
            .await
            .map_err(unavailable)?;
            rows.iter()
                .map(|row| {
                    let kind: String = row.try_get("kind").map_err(unavailable)?;
                    Ok(CatalogRow {
                        id: row.try_get("id").map_err(unavailable)?,
                        kind: kind_from_name(&kind)?,
                        position: row.try_get("position").map_err(unavailable)?,
                        entry: row.try_get::<Value, _>("entry").map_err(unavailable)?,
                    })
                })
                .collect()
        })
    }

    fn seed(&self, rows: Vec<CatalogRow>) -> RepositoryFuture<'_, bool> {
        Box::pin(async move {
            let mut transaction = self.pool.begin().await.map_err(unavailable)?;
            // Writers wait here (readers do not), so of two servers starting together the second
            // finds the first one's rows and stores nothing.
            sqlx::query("LOCK TABLE catalog_entries IN EXCLUSIVE MODE")
                .execute(&mut *transaction)
                .await
                .map_err(unavailable)?;
            let stored: i64 = sqlx::query_scalar("SELECT count(*) FROM catalog_entries")
                .fetch_one(&mut *transaction)
                .await
                .map_err(unavailable)?;
            if stored > 0 {
                return Ok(false);
            }
            for row in &rows {
                sqlx::query(
                    "INSERT INTO catalog_entries (id, kind, position, entry) VALUES ($1, $2, $3, $4)",
                )
                .bind(&row.id)
                .bind(kind_name(row.kind))
                .bind(row.position)
                .bind(&row.entry)
                .execute(&mut *transaction)
                .await
                .map_err(unavailable)?;
            }
            transaction.commit().await.map_err(unavailable)?;
            Ok(true)
        })
    }
}
