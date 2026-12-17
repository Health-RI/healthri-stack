//! Where the products and projects are kept, as the rest of the server sees it.
//!
//! The trait is the seam between what is stored (rows, in Postgres) and what the server does with
//! them (read, check, serve; see `catalog_loader` and `product_store`). Two things implement it:
//! `PgCatalogRepository` (in `catalog_postgres`), which is the real one, and
//! [`MemoryCatalogRepository`], which keeps the rows in a `Vec` so the server's logic is tested
//! without a database. Both are held to the same behaviour by one set of contract tests
//! (`tests/catalog_repository.rs`), so the stand-in cannot quietly drift from the real thing.
//!
//! A row keeps the product or project as the products file writes it (`entry`), whole. The database
//! does not look inside it: every rule (lengths, allowed GitHub organisations, one id once) is
//! checked in Rust, in one place, by the same code that checks the file.
//!
//! A change to a row and the record of who made it are one call ([`CatalogRepository::apply`]) and
//! one transaction, so there is never a change without its record or a record without its change.

use std::{
    future::Future,
    pin::Pin,
    sync::{Mutex, PoisonError},
};

use serde_json::Value;

use crate::{
    product_changes::ProductChange,
    products::{ProductCatalog, ProductKind},
};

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

/// A product or project to store: a [`CatalogRow`] before it has a position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewRow {
    pub id: String,
    pub kind: ProductKind,
    pub entry: Value,
}

/// A change to the stored rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RowChange {
    /// A new entry, after all the others.
    Insert(NewRow),
    /// The entry `id` replaced by `with`, which may have another id. It keeps its position.
    Replace { id: String, with: NewRow },
    /// The entry `id` removed.
    Delete { id: String },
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
    /// A change names an entry that is not stored.
    #[error("there is no stored product or project {0:?}")]
    Missing(String),
    /// A change would store an id that another entry already has.
    #[error("a product or project {0:?} is stored already")]
    Conflict(String),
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

    /// Makes `change` and records it as `record`, both or neither.
    ///
    /// # Errors
    ///
    /// [`RepositoryError::Missing`] when a replaced or deleted entry is not stored,
    /// [`RepositoryError::Conflict`] when an inserted or replacing id is another entry's, and
    /// [`RepositoryError::Unavailable`] otherwise. Nothing is changed or recorded on any of them.
    fn apply(&self, change: RowChange, record: ProductChange) -> RepositoryFuture<'_, ()>;

    /// `limit` recorded changes after the first `offset`, newest first, and how many are recorded
    /// in all. The order is total (time, then the order they were recorded in), so a page
    /// boundary never reshuffles.
    fn changes(
        &self,
        offset: usize,
        limit: usize,
    ) -> RepositoryFuture<'_, (Vec<ProductChange>, usize)>;

    /// Removes the recorded changes made before `before` (seconds since 1 January 1970, UTC), and
    /// answers how many it removed. Only the record: the products themselves are not touched.
    fn forget_changes_before(&self, before: u64) -> RepositoryFuture<'_, usize>;
}

#[derive(Debug, Default)]
struct Stored {
    rows: Vec<CatalogRow>,
    changes: Vec<ProductChange>,
}

/// The rows kept in memory, for tests. It is not for running a server: nothing survives it.
#[derive(Debug, Default)]
pub struct MemoryCatalogRepository {
    stored: Mutex<Stored>,
}

impl MemoryCatalogRepository {
    /// A repository that holds `catalog` already, without a record of any change: for a test that
    /// starts from a list. Nothing in the server fills a repository this way; the list is made in
    /// PO Box.
    ///
    /// # Errors
    ///
    /// Never in practice: an entry always serialises (see [`crate::products::Product::stored_entry`]).
    pub fn holding(catalog: &ProductCatalog) -> Result<Self, serde_json::Error> {
        let rows = catalog
            .all()
            .iter()
            .zip(0_i32..)
            .map(|(product, position)| {
                Ok(CatalogRow {
                    id: product.id.clone(),
                    kind: product.kind,
                    position,
                    entry: product.stored_entry()?,
                })
            })
            .collect::<Result<Vec<_>, serde_json::Error>>()?;
        Ok(Self {
            stored: Mutex::new(Stored {
                rows,
                changes: Vec::new(),
            }),
        })
    }

    fn stored(&self) -> std::sync::MutexGuard<'_, Stored> {
        self.stored.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The rows as they are stored now, by position, without waiting: for a test to look at.
    #[must_use]
    pub fn stored_rows(&self) -> Vec<CatalogRow> {
        let mut rows = self.stored().rows.clone();
        rows.sort_by_key(|row| row.position);
        rows
    }
}

/// What the table's `CHECK` guarantees, for the in-memory repository to guarantee too, so that a
/// test run on it cannot pass with a row the database would refuse: the column and the entry name
/// the same id.
fn agree_with_entry(new: &NewRow) -> Result<(), RepositoryError> {
    if new.entry.get("id").and_then(Value::as_str) == Some(new.id.as_str()) {
        Ok(())
    } else {
        Err(RepositoryError::Refused(format!(
            "the row {:?} holds an entry with another id",
            new.id
        )))
    }
}

impl Stored {
    /// What Postgres does with a change, in memory: the same refusals, the same position rules.
    fn apply(&mut self, change: RowChange) -> Result<(), RepositoryError> {
        match change {
            RowChange::Insert(new) => {
                agree_with_entry(&new)?;
                if self.rows.iter().any(|row| row.id == new.id) {
                    return Err(RepositoryError::Conflict(new.id));
                }
                let position = self
                    .rows
                    .iter()
                    .map(|row| row.position)
                    .max()
                    .map_or(0, |last| last + 1);
                self.rows.push(CatalogRow {
                    id: new.id,
                    kind: new.kind,
                    position,
                    entry: new.entry,
                });
            }
            RowChange::Replace { id, with } => {
                agree_with_entry(&with)?;
                if with.id != id && self.rows.iter().any(|row| row.id == with.id) {
                    return Err(RepositoryError::Conflict(with.id));
                }
                let row = self
                    .rows
                    .iter_mut()
                    .find(|row| row.id == id)
                    .ok_or(RepositoryError::Missing(id))?;
                row.id = with.id;
                row.kind = with.kind;
                row.entry = with.entry;
            }
            RowChange::Delete { id } => {
                let before = self.rows.len();
                self.rows.retain(|row| row.id != id);
                if self.rows.len() == before {
                    return Err(RepositoryError::Missing(id));
                }
            }
        }
        Ok(())
    }
}

impl CatalogRepository for MemoryCatalogRepository {
    fn rows(&self) -> RepositoryFuture<'_, Vec<CatalogRow>> {
        Box::pin(async move { Ok(self.stored_rows()) })
    }

    fn apply(&self, change: RowChange, record: ProductChange) -> RepositoryFuture<'_, ()> {
        Box::pin(async move {
            {
                let mut stored = self.stored();
                stored.apply(change)?;
                stored.changes.push(record);
            }
            Ok(())
        })
    }

    fn forget_changes_before(&self, before: u64) -> RepositoryFuture<'_, usize> {
        Box::pin(async move {
            let mut stored = self.stored();
            let held = stored.changes.len();
            stored.changes.retain(|change| change.at >= before);
            Ok(held - stored.changes.len())
        })
    }

    fn changes(
        &self,
        offset: usize,
        limit: usize,
    ) -> RepositoryFuture<'_, (Vec<ProductChange>, usize)> {
        Box::pin(async move {
            let stored = self.stored();
            let page = stored
                .changes
                .iter()
                .rev()
                .skip(offset)
                .take(limit)
                .cloned()
                .collect();
            Ok((page, stored.changes.len()))
        })
    }
}
