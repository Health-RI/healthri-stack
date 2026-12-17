//! The products and projects in Postgres: the real [`CatalogRepository`], and the connection the
//! server opens at start-up (which also brings the schema up to date).
//!
//! One row per product or project, the entry kept whole in a `jsonb` column (see
//! `migrations/0001_catalog_entries.sql`), and one row per recorded change (`0002`). Queries are
//! plain runtime-checked SQL, as in the other servers; nothing here needs the database at compile
//! time.

use anyhow::Context;
use atlassian_oauth::Secret;
use serde_json::Value;
use sqlx::{PgPool, Row, error::ErrorKind, postgres::PgPoolOptions};

use crate::{
    catalog_repository::{
        CatalogRepository, CatalogRow, NewRow, RepositoryError, RepositoryFuture, RowChange,
    },
    product_changes::{ChangeAction, ProductChange},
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

/// An error from storing an entry under `id`: another entry having that id is a conflict, which
/// the person can fix; anything else is the database being unavailable.
fn storing(id: &str) -> impl FnOnce(sqlx::Error) -> RepositoryError + '_ {
    move |error| {
        if error
            .as_database_error()
            .is_some_and(|db| db.kind() == ErrorKind::UniqueViolation)
        {
            RepositoryError::Conflict(id.to_owned())
        } else {
            unavailable(error)
        }
    }
}

/// Takes the lock that makes writers wait for one another (readers are not held up).
async fn lock_for_writing(
    transaction: &mut sqlx::Transaction<'_, sqlx::Postgres>,
) -> Result<(), RepositoryError> {
    sqlx::query("LOCK TABLE catalog_entries IN EXCLUSIVE MODE")
        .execute(&mut **transaction)
        .await
        .map_err(unavailable)?;
    Ok(())
}

async fn write_row(
    transaction: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    change: RowChange,
) -> Result<(), RepositoryError> {
    match change {
        RowChange::Insert(NewRow { id, kind, entry }) => {
            sqlx::query(
                "INSERT INTO catalog_entries (id, kind, position, entry) VALUES ($1, $2, \
                 (SELECT COALESCE(MAX(position) + 1, 0) FROM catalog_entries), $3)",
            )
            .bind(&id)
            .bind(kind_name(kind))
            .bind(&entry)
            .execute(&mut **transaction)
            .await
            .map_err(storing(&id))?;
        }
        RowChange::Replace {
            id,
            with:
                NewRow {
                    id: new_id,
                    kind,
                    entry,
                },
        } => {
            let done = sqlx::query(
                "UPDATE catalog_entries SET id = $2, kind = $3, entry = $4 \
                 WHERE id = $1",
            )
            .bind(&id)
            .bind(&new_id)
            .bind(kind_name(kind))
            .bind(&entry)
            .execute(&mut **transaction)
            .await
            .map_err(storing(&new_id))?;
            if done.rows_affected() == 0 {
                return Err(RepositoryError::Missing(id));
            }
        }
        RowChange::Delete { id } => {
            let done = sqlx::query("DELETE FROM catalog_entries WHERE id = $1")
                .bind(&id)
                .execute(&mut **transaction)
                .await
                .map_err(unavailable)?;
            if done.rows_affected() == 0 {
                return Err(RepositoryError::Missing(id));
            }
        }
    }
    Ok(())
}

async fn write_record(
    transaction: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    record: &ProductChange,
) -> Result<(), RepositoryError> {
    let at =
        i64::try_from(record.at).map_err(|error| RepositoryError::Unavailable(Box::new(error)))?;
    sqlx::query(
        "INSERT INTO catalog_changes (at, editor, editor_name, action, product_id, product_name, \
         fields) VALUES (to_timestamp($1::bigint::double precision), $2, $3, $4, $5, $6, $7)",
    )
    .bind(at)
    .bind(&record.editor)
    .bind(&record.editor_name)
    .bind(record.action.as_str())
    .bind(&record.product_id)
    .bind(&record.product_name)
    .bind(&record.fields)
    .execute(&mut **transaction)
    .await
    .map_err(unavailable)?;
    Ok(())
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

    fn apply(&self, change: RowChange, record: ProductChange) -> RepositoryFuture<'_, ()> {
        Box::pin(async move {
            let mut transaction = self.pool.begin().await.map_err(unavailable)?;
            lock_for_writing(&mut transaction).await?;
            write_row(&mut transaction, change).await?;
            write_record(&mut transaction, &record).await?;
            // Dropped without this on any error above: the row change and its record are undone
            // together. If the connection is lost while the commit is on its way, the database may
            // have committed although this answers an error: the server then does not apply the
            // change to the list in use, and the next change made from that list can find the
            // entry gone or renamed (`Missing` or `Conflict`). Restarting reads what is stored.
            transaction.commit().await.map_err(unavailable)?;
            Ok(())
        })
    }

    fn forget_changes_before(&self, before: u64) -> RepositoryFuture<'_, usize> {
        Box::pin(async move {
            let before = i64::try_from(before)
                .map_err(|error| RepositoryError::Unavailable(Box::new(error)))?;
            let done = sqlx::query(
                "DELETE FROM catalog_changes WHERE at < to_timestamp($1::bigint::double precision)",
            )
            .bind(before)
            .execute(&self.pool)
            .await
            .map_err(unavailable)?;
            usize::try_from(done.rows_affected())
                .map_err(|error| RepositoryError::Unavailable(Box::new(error)))
        })
    }

    fn changes(
        &self,
        offset: usize,
        limit: usize,
    ) -> RepositoryFuture<'_, (Vec<ProductChange>, usize)> {
        Box::pin(async move {
            let as_bigint = |number: usize| {
                i64::try_from(number).map_err(|error| RepositoryError::Unavailable(Box::new(error)))
            };
            let (offset, limit) = (as_bigint(offset)?, as_bigint(limit)?);
            let total: i64 = sqlx::query_scalar("SELECT count(*) FROM catalog_changes")
                .fetch_one(&self.pool)
                .await
                .map_err(unavailable)?;
            let rows = sqlx::query(
                "SELECT extract(epoch FROM at)::bigint AS at_seconds, editor, editor_name, \
                 action, product_id, product_name, fields \
                 FROM catalog_changes ORDER BY at DESC, id DESC LIMIT $1 OFFSET $2",
            )
            .bind(limit)
            .bind(offset)
            .fetch_all(&self.pool)
            .await
            .map_err(unavailable)?;
            let page = rows
                .iter()
                .map(|row| {
                    let action: String = row.try_get("action").map_err(unavailable)?;
                    let at: i64 = row.try_get("at_seconds").map_err(unavailable)?;
                    Ok(ProductChange {
                        at: u64::try_from(at).map_err(|_| {
                            RepositoryError::Unreadable(format!("a change recorded at {at}"))
                        })?,
                        editor: row.try_get("editor").map_err(unavailable)?,
                        editor_name: row.try_get("editor_name").map_err(unavailable)?,
                        action: ChangeAction::from_name(&action).ok_or_else(|| {
                            RepositoryError::Unreadable(format!("unknown action {action:?}"))
                        })?,
                        product_id: row.try_get("product_id").map_err(unavailable)?,
                        product_name: row.try_get("product_name").map_err(unavailable)?,
                        fields: row.try_get("fields").map_err(unavailable)?,
                    })
                })
                .collect::<Result<Vec<_>, RepositoryError>>()?;
            let total = usize::try_from(total)
                .map_err(|error| RepositoryError::Unavailable(Box::new(error)))?;
            Ok((page, total))
        })
    }
}
