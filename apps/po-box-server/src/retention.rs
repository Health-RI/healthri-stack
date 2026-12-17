//! How long what PO Box records about people is kept, and the job that removes older rows.
//!
//! The record of who changed which product or project (`catalog_changes`) holds an editor's
//! Atlassian account id and name. It is kept [`RETENTION_MONTHS`] months and then removed, so the
//! limit is something the server does and not only something the docs say. The job runs when the
//! server starts and then every [`PURGE_EVERY`], so a server that stays up for months still removes
//! what is old. A purge that fails is logged and tried again at the next turn; it never stops the
//! server.

use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use tokio::task::JoinHandle;

use crate::catalog_repository::{CatalogRepository, RepositoryError};

/// How long a record about a person is kept.
pub const RETENTION_MONTHS: u64 = 24;
/// A month as the cut-off counts it: a mean Gregorian month, 30.4375 days.
const SECONDS_PER_MONTH: u64 = 2_629_800;
/// How often old rows are looked for.
pub const PURGE_EVERY: Duration = Duration::from_hours(24);

/// The time before which a record is too old at `now` (seconds since 1 January 1970).
#[must_use]
pub const fn cut_off(now: u64) -> u64 {
    now.saturating_sub(RETENTION_MONTHS * SECONDS_PER_MONTH)
}

/// What a purge removed, by kind.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Purged {
    pub catalog_changes: usize,
}

pub struct Retention {
    catalog: Arc<dyn CatalogRepository>,
}

impl std::fmt::Debug for Retention {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Retention").finish_non_exhaustive()
    }
}

impl Retention {
    #[must_use]
    pub fn new(catalog: Arc<dyn CatalogRepository>) -> Self {
        Self { catalog }
    }

    /// Removes what is older than [`RETENTION_MONTHS`] at `now`.
    ///
    /// # Errors
    ///
    /// When a record cannot be removed; what was removed before that stays removed.
    pub async fn purge(&self, now: u64) -> Result<Purged, RepositoryError> {
        let before = cut_off(now);
        Ok(Purged {
            catalog_changes: self.catalog.forget_changes_before(before).await?,
        })
    }

    /// Purges now and then every [`PURGE_EVERY`], for as long as the server runs.
    #[must_use]
    pub fn spawn(self) -> JoinHandle<()> {
        tokio::spawn(async move {
            let mut every = tokio::time::interval(PURGE_EVERY);
            loop {
                every.tick().await;
                let now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs();
                match self.purge(now).await {
                    Ok(purged) => {
                        tracing::info!(
                            catalog_changes = purged.catalog_changes,
                            "records past their retention were removed"
                        );
                    }
                    Err(error) => {
                        tracing::error!(%error, "records past their retention could not be removed, so they are tried again at the next turn");
                    }
                }
            }
        })
    }
}

#[cfg(test)]
// A failed `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::{
        catalog_repository::{MemoryCatalogRepository, NewRow, RowChange},
        product_changes::{ChangeAction, ProductChange},
        products::ProductKind,
    };

    const YEAR: u64 = 12 * SECONDS_PER_MONTH;

    async fn changed_at(repository: &MemoryCatalogRepository, id: &str, at: u64) {
        let entry = serde_json::json!({"id": id});
        repository
            .apply(
                RowChange::Insert(NewRow {
                    id: id.to_owned(),
                    kind: ProductKind::Product,
                    entry,
                }),
                ProductChange {
                    at,
                    editor: "acc-1".to_owned(),
                    editor_name: Some("Ed Editor".to_owned()),
                    action: ChangeAction::Added,
                    product_id: id.to_owned(),
                    product_name: id.to_owned(),
                    fields: Vec::new(),
                },
            )
            .await
            .unwrap();
    }

    #[test]
    fn the_cut_off_is_twenty_four_months_back_and_never_below_zero() {
        assert_eq!(cut_off(10 * YEAR), 8 * YEAR);
        assert_eq!(cut_off(YEAR), 0);
    }

    #[tokio::test]
    async fn a_purge_removes_the_record_of_changes_past_twenty_four_months_and_keeps_the_rest() {
        let repository = Arc::new(MemoryCatalogRepository::default());
        let now = 10 * YEAR;
        changed_at(&repository, "old", now - 3 * YEAR).await;
        changed_at(&repository, "just-too-old", cut_off(now) - 1).await;
        changed_at(&repository, "just-in-time", cut_off(now)).await;
        changed_at(&repository, "new", now - 10).await;

        let purged = Retention::new(Arc::clone(&repository) as Arc<dyn CatalogRepository>)
            .purge(now)
            .await
            .unwrap();

        assert_eq!(purged, Purged { catalog_changes: 2 });
        let (left, total) = repository.changes(0, 10).await.unwrap();
        assert_eq!(total, 2);
        assert_eq!(
            left.iter()
                .map(|c| c.product_id.as_str())
                .collect::<Vec<_>>(),
            ["new", "just-in-time"]
        );
        // What the products are is not part of the record.
        assert_eq!(repository.rows().await.unwrap().len(), 4);
    }
}
