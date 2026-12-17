//! Where the products and projects are kept, as the rest of the server sees it.
//!
//! The trait is the seam between what is stored (rows, in Postgres) and what the server does with
//! them (read, check, serve; see `catalog_loader`). Two things implement it: `PgCatalogRepository`
//! (in `catalog_postgres`), which is the real one, and [`MemoryCatalogRepository`], which keeps the
//! rows in a `Vec` so the server's logic is tested without a database. Both are held to the same
//! behaviour by one set of contract tests (`tests/catalog_repository.rs`), so the stand-in cannot
//! quietly drift from the real thing.
//!
//! A row keeps the product or project as the products file writes it (`entry`), whole. The database
//! does not look inside it: every rule (lengths, allowed GitHub organisations, one id once) is
//! checked in Rust, in one place, by the same code that checks the file.

use std::{
    collections::HashSet,
    future::Future,
    pin::Pin,
    sync::{Mutex, PoisonError},
};

use serde_json::Value;

use crate::products::ProductKind;

/// One product or project as it is stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogRow {
    pub id: String,
    pub kind: ProductKind,
    /// The order the rows of its kind are shown in. Unique within a kind: the two lists are
    /// numbered apart.
    pub position: i32,
    /// The entry as the products file writes it.
    pub entry: Value,
}

/// Why the rows could not be read or written. The cause is kept for the log, not for a person.
#[derive(Debug, thiserror::Error)]
pub enum RepositoryError {
    #[error("the products and projects could not be read from or written to the database")]
    Unavailable(#[source] Box<dyn std::error::Error + Send + Sync>),
    /// A stored row that the code does not know how to read (a kind it has never written).
    #[error("a stored product or project is not in a form this server writes: {0}")]
    Unreadable(String),
    /// Rows the table would refuse: an id or a position used twice, or an id that differs from the
    /// one inside its entry. Only the in-memory repository says it this way; the database reports
    /// the violated constraint as [`RepositoryError::Unavailable`].
    #[error("the rows break what the table guarantees: {0}")]
    Refused(String),
}

/// What a repository's methods return.
///
/// Written out, rather than as `async fn`, so the trait can be held as `Arc<dyn CatalogRepository>`
/// by the parts of the server that need either implementation without being generic over it.
pub type RepositoryFuture<'a, T> =
    Pin<Box<dyn Future<Output = Result<T, RepositoryError>> + Send + 'a>>;

pub trait CatalogRepository: Send + Sync {
    /// Every row, in the order of their `position`.
    fn rows(&self) -> RepositoryFuture<'_, Vec<CatalogRow>>;

    /// Stores `rows` when nothing is stored yet, and answers whether it did. When something is
    /// stored already, it changes nothing and answers `false`: two servers starting together both
    /// ask, and exactly one of them seeds. All rows are stored or none.
    fn seed(&self, rows: Vec<CatalogRow>) -> RepositoryFuture<'_, bool>;
}

/// What the `catalog_entries` table guarantees, for the in-memory repository to guarantee too, so
/// that a test run on it cannot pass with rows the database would refuse: every id once, every
/// position once within its kind, and an id that is text and equal to the one inside its entry.
fn check_like_the_table(rows: &[CatalogRow]) -> Result<(), RepositoryError> {
    let mut ids = HashSet::new();
    let mut positions = HashSet::new();
    for row in rows {
        if !ids.insert(row.id.as_str()) {
            return Err(RepositoryError::Refused(format!(
                "the id {:?} is used twice",
                row.id
            )));
        }
        if !positions.insert((row.kind == ProductKind::Project, row.position)) {
            return Err(RepositoryError::Refused(format!(
                "the position {} is used twice by {:?}",
                row.position, row.kind
            )));
        }
        if row.entry.get("id").and_then(Value::as_str) != Some(row.id.as_str()) {
            return Err(RepositoryError::Refused(format!(
                "the row {:?} holds an entry with another id",
                row.id
            )));
        }
    }
    Ok(())
}

/// The rows kept in memory, for tests. It is not for running a server: nothing survives it.
#[derive(Debug, Default)]
pub struct MemoryCatalogRepository {
    rows: Mutex<Vec<CatalogRow>>,
}

impl CatalogRepository for MemoryCatalogRepository {
    fn rows(&self) -> RepositoryFuture<'_, Vec<CatalogRow>> {
        Box::pin(async move {
            let mut rows = self
                .rows
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone();
            rows.sort_by_key(|row| row.position);
            Ok(rows)
        })
    }

    fn seed(&self, rows: Vec<CatalogRow>) -> RepositoryFuture<'_, bool> {
        Box::pin(async move {
            // Refused before anything is stored, as the table would: all rows or none.
            check_like_the_table(&rows)?;
            let seeded = {
                let mut stored = self.rows.lock().unwrap_or_else(PoisonError::into_inner);
                let empty = stored.is_empty();
                if empty {
                    *stored = rows;
                }
                empty
            };
            Ok(seeded)
        })
    }
}
