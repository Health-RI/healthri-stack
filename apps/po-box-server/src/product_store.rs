//! The products and projects in use, and the one place they are changed.
//!
//! The catalog is read from the database when the server starts (`catalog_loader`) and handed out
//! as an immutable snapshot ([`ProductStore::snapshot`]): a request that holds one sees the same
//! list from its first line to its last, however the list changes meanwhile. A change goes through
//! [`ProductStore::add`], [`ProductStore::replace`] or [`ProductStore::remove`], each of which
//!
//! 1. takes the write lock, so two changes at once are applied one after the other and neither is
//!    lost,
//! 2. builds the changed list and holds it to every rule the products file is held to, plus the
//!    allowed GitHub organisations,
//! 3. stores the change and the record of who made it in one transaction
//!    (`CatalogRepository::apply`), so the database holds the old list or the new one, never half
//!    of either, and never a change without its record,
//! 4. and only then replaces the snapshot, so what is served never runs ahead of what a restart
//!    would read.
//!
//! A change that fails at any step leaves the database and the snapshot as they were. The snapshot
//! is this process's copy of the database: one lock in this process, and a table lock in the
//! database, keep writers apart, but a second server changing the list would not update this one's
//! snapshot, which is why the service runs as one instance (see `docs/po-box-containers.md`).

use std::sync::{Arc, PoisonError, RwLock};

use tokio::sync::Mutex as AsyncMutex;

use crate::{
    catalog_repository::{CatalogRepository, NewRow, RepositoryError, RowChange},
    clock,
    product_changes::{ChangesPage, ProductChange},
    product_entry::{FieldProblem, ProductEntry, StoredEntry, problem_for},
    products::{AllowedOwners, Product, ProductCatalog, ProductsError},
};

/// Why a change was not made.
#[derive(Debug, thiserror::Error)]
pub enum SaveError {
    /// The change breaks a rule of the products file or names a GitHub organisation that is not
    /// allowed. Each problem names the input it concerns.
    #[error("the change breaks the rules of the products file")]
    Invalid(Vec<FieldProblem>),
    #[error("there is no such product or project")]
    NotFound,
    /// The entry was changed after the copy the change was made from was read, so applying it
    /// would undo that change without anyone having seen it.
    #[error("the product or project was changed by someone else since it was read")]
    Stale,
    /// The database could not store the change. The reason is logged, not returned.
    #[error("the change could not be stored")]
    NotWritten,
}

/// What a change did, with the product or project as the list held it before and after.
#[derive(Debug, Clone)]
pub enum Saved {
    Added(Product),
    Changed { before: Product, after: Product },
    Removed(Product),
}

impl Saved {
    /// The product or project as it was before the change: none for an addition.
    #[must_use]
    pub const fn before(&self) -> Option<&Product> {
        match self {
            Self::Added(_) => None,
            Self::Changed { before, .. } | Self::Removed(before) => Some(before),
        }
    }

    /// The product or project as it is after the change: none for a removal.
    #[must_use]
    pub const fn after(&self) -> Option<&Product> {
        match self {
            Self::Added(after) | Self::Changed { after, .. } => Some(after),
            Self::Removed(_) => None,
        }
    }

    /// The product or project as saved, as the edit screen reads it: none for a removal.
    #[must_use]
    pub fn entry(&self) -> Option<StoredEntry> {
        self.after().map(StoredEntry::from)
    }
}

/// Who is making a change, for the record of it.
#[derive(Debug, Clone, Copy)]
pub struct ChangedBy<'a> {
    /// The editor's Atlassian account id.
    pub account_id: &'a str,
    /// Their name in Atlassian, when it is known.
    pub name: Option<&'a str>,
}

pub struct ProductStore {
    inner: Arc<Inner>,
}

/// What a change works on. Shared through an `Arc` so that a change can run as a task of its own:
/// see [`detached`].
struct Inner {
    repository: Arc<dyn CatalogRepository>,
    owners: AllowedOwners,
    current: RwLock<Arc<ProductCatalog>>,
    /// Held from reading the list to swapping it, so changes are applied one at a time.
    writing: AsyncMutex<()>,
}

// Written by hand: the repository is a trait object, which has no `Debug` to derive from, and what
// matters in a log line is not what it holds.
impl std::fmt::Debug for ProductStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProductStore")
            .field("products", &self.snapshot().all().len())
            .finish_non_exhaustive()
    }
}

impl Inner {
    /// A store of `catalog`, which was read from `repository` and is written back there.
    ///
    /// # Errors
    ///
    /// When the catalog lists a repository of an organisation that is not in `owners`. The server
    /// refuses to start on it: what is stored must hold to the same rules a change is held to.
    fn new(
        catalog: ProductCatalog,
        repository: Arc<dyn CatalogRepository>,
        owners: AllowedOwners,
    ) -> Result<Self, ProductsError> {
        catalog.check_owners(&owners)?;
        Ok(Self {
            repository,
            owners,
            current: RwLock::new(Arc::new(catalog)),
            writing: AsyncMutex::new(()),
        })
    }

    /// The list as it is now. It does not change under the holder, whatever is saved next.
    fn snapshot(&self) -> Arc<ProductCatalog> {
        Arc::clone(&self.current.read().unwrap_or_else(PoisonError::into_inner))
    }

    /// Every project, then every product, as the edit screen reads them.
    fn entries(&self) -> Vec<StoredEntry> {
        self.snapshot()
            .all()
            .iter()
            .map(StoredEntry::from)
            .collect()
    }

    async fn changes(&self, page: u32, page_size: u32) -> Result<ChangesPage, RepositoryError> {
        let offset =
            usize::try_from(u64::from(page - 1) * u64::from(page_size)).unwrap_or(usize::MAX);
        let (items, total) = self.repository.changes(offset, page_size as usize).await?;
        Ok(ChangesPage {
            items,
            total,
            page,
            page_size,
        })
    }

    /// Adds a product or project.
    ///
    /// # Errors
    ///
    /// [`SaveError::Invalid`] when it breaks a rule (an id already in use, say), or
    /// [`SaveError::NotWritten`] when the database cannot store it.
    async fn add(&self, entry: ProductEntry, by: ChangedBy<'_>) -> Result<Saved, SaveError> {
        let product = entry.clone().into_product().map_err(SaveError::Invalid)?;
        let _writing = self.writing.lock().await;
        let mut products = self.snapshot().all().to_vec();
        products.push(product.clone());
        let catalog = self.checked(products, &entry)?;
        let saved = Saved::Added(product.clone());
        let change = RowChange::Insert(new_row(&product)?);
        self.publish(catalog, change, &saved, by, &entry).await?;
        Ok(saved)
    }

    /// Replaces the product or project `id` with `entry`, which may give it another id. `revision`
    /// is that of the copy `entry` was made from.
    ///
    /// # Errors
    ///
    /// [`SaveError::NotFound`] when there is no `id`, [`SaveError::Stale`] when `revision` is not
    /// that of the entry now, otherwise as [`ProductStore::add`].
    async fn replace(
        &self,
        id: &str,
        revision: &str,
        entry: ProductEntry,
        by: ChangedBy<'_>,
    ) -> Result<Saved, SaveError> {
        let product = entry.clone().into_product().map_err(SaveError::Invalid)?;
        let _writing = self.writing.lock().await;
        let mut products = self.snapshot().all().to_vec();
        let at = position(&products, id).ok_or(SaveError::NotFound)?;
        require_revision(&products[at], revision)?;
        let before = std::mem::replace(&mut products[at], product.clone());
        let catalog = self.checked(products, &entry)?;
        let saved = Saved::Changed {
            before,
            after: product.clone(),
        };
        let change = RowChange::Replace {
            id: id.to_owned(),
            with: new_row(&product)?,
        };
        self.publish(catalog, change, &saved, by, &entry).await?;
        Ok(saved)
    }

    /// Removes the product or project `id`, which was last read as `revision`.
    ///
    /// # Errors
    ///
    /// [`SaveError::NotFound`] when there is no `id`, [`SaveError::Stale`] when `revision` is not
    /// that of the entry now, [`SaveError::NotWritten`] when the database cannot store the change.
    async fn remove(
        &self,
        id: &str,
        revision: &str,
        by: ChangedBy<'_>,
    ) -> Result<Saved, SaveError> {
        let _writing = self.writing.lock().await;
        let mut products = self.snapshot().all().to_vec();
        let at = position(&products, id).ok_or(SaveError::NotFound)?;
        require_revision(&products[at], revision)?;
        let before = products.remove(at);
        // Removing one cannot break a rule that held for the whole list, so this does not fail.
        let catalog = ProductCatalog::from_products(products).map_err(|error| {
            tracing::error!(%error, "the list without the removed product is not valid");
            SaveError::NotWritten
        })?;
        // A removal has no entry of its own to refuse, so this is only what a refusal would name.
        let removed = ProductEntry::from(&before);
        let saved = Saved::Removed(before);
        let change = RowChange::Delete { id: id.to_owned() };
        self.publish(catalog, change, &saved, by, &removed).await?;
        Ok(saved)
    }

    /// `products` as a catalog, when it keeps every rule; otherwise the input that breaks one.
    fn checked(
        &self,
        products: Vec<Product>,
        entry: &ProductEntry,
    ) -> Result<ProductCatalog, SaveError> {
        let invalid = |error: &ProductsError| {
            SaveError::Invalid(vec![problem_for(error, entry, &self.owners)])
        };
        let catalog = ProductCatalog::from_products(products).map_err(|e| invalid(&e))?;
        catalog
            .check_owners(&self.owners)
            .map_err(|e| invalid(&e))?;
        Ok(catalog)
    }

    /// Stores `change` and the record of it, and, once that has worked, makes `catalog` the list
    /// in use. `entry` is the one the change is about, for naming the input of a refusal.
    async fn publish(
        &self,
        catalog: ProductCatalog,
        change: RowChange,
        saved: &Saved,
        by: ChangedBy<'_>,
        entry: &ProductEntry,
    ) -> Result<(), SaveError> {
        let record = ProductChange::of(saved, by.account_id, by.name, clock::now());
        self.repository
            .apply(change, record)
            .await
            .map_err(|error| match error {
                // Only a second writer can get here (the list in this process had no such id);
                // the person sees what they would have seen had it been in the list.
                RepositoryError::Conflict(id) => SaveError::Invalid(vec![problem_for(
                    &ProductsError::DuplicateId(id),
                    entry,
                    &self.owners,
                )]),
                RepositoryError::Missing(_) => SaveError::NotFound,
                error => {
                    tracing::error!(%error, "a change to the products could not be stored");
                    SaveError::NotWritten
                }
            })?;
        *self.current.write().unwrap_or_else(PoisonError::into_inner) = Arc::new(catalog);
        Ok(())
    }
}

impl ProductStore {
    /// A store of `catalog`, which was read from `repository` and is written back there.
    ///
    /// # Errors
    ///
    /// When the catalog lists a repository of an organisation that is not in `owners`. The server
    /// refuses to start on it: what is stored must hold to the same rules a change is held to.
    pub fn new(
        catalog: ProductCatalog,
        repository: Arc<dyn CatalogRepository>,
        owners: AllowedOwners,
    ) -> Result<Self, ProductsError> {
        Ok(Self {
            inner: Arc::new(Inner::new(catalog, repository, owners)?),
        })
    }

    /// The list as it is now. It does not change under the holder, whatever is saved next.
    #[must_use]
    pub fn snapshot(&self) -> Arc<ProductCatalog> {
        self.inner.snapshot()
    }

    /// Every project, then every product, as the edit screen reads them.
    #[must_use]
    pub fn entries(&self) -> Vec<StoredEntry> {
        self.inner.entries()
    }

    /// A page of the recorded changes, newest first, counting pages from 1. The caller has checked
    /// that `page` and `page_size` are in range.
    ///
    /// # Errors
    ///
    /// When the record cannot be read.
    pub async fn changes(&self, page: u32, page_size: u32) -> Result<ChangesPage, RepositoryError> {
        self.inner.changes(page, page_size).await
    }

    /// Adds a product or project.
    ///
    /// The change runs to its end even if the request that asked for it is dropped (a person
    /// closing the page while it is saved): see [`detached`].
    ///
    /// # Errors
    ///
    /// [`SaveError::Invalid`] when it breaks a rule (an id already in use, say), or
    /// [`SaveError::NotWritten`] when the database cannot store it.
    pub async fn add(&self, entry: ProductEntry, by: ChangedBy<'_>) -> Result<Saved, SaveError> {
        let inner = Arc::clone(&self.inner);
        let editor = Editor::from(by);
        detached(async move { inner.add(entry, editor.as_changed_by()).await }).await
    }

    /// Replaces the product or project `id` with `entry`, which may give it another id. `revision`
    /// is that of the copy `entry` was made from ([`StoredEntry::revision`]): a change made from a
    /// copy that is out of date is refused rather than undoing what someone saved since.
    ///
    /// # Errors
    ///
    /// [`SaveError::NotFound`] when there is no `id`, [`SaveError::Stale`] when `revision` is not
    /// that of the entry now, otherwise as [`ProductStore::add`].
    pub async fn replace(
        &self,
        id: &str,
        revision: &str,
        entry: ProductEntry,
        by: ChangedBy<'_>,
    ) -> Result<Saved, SaveError> {
        let inner = Arc::clone(&self.inner);
        let id = id.to_owned();
        let revision = revision.to_owned();
        let editor = Editor::from(by);
        detached(async move {
            inner
                .replace(&id, &revision, entry, editor.as_changed_by())
                .await
        })
        .await
    }

    /// Removes the product or project `id`, which was last read as `revision`.
    ///
    /// # Errors
    ///
    /// [`SaveError::NotFound`] when there is no `id`, [`SaveError::Stale`] when `revision` is not
    /// that of the entry now, [`SaveError::NotWritten`] when the database cannot store the change.
    pub async fn remove(
        &self,
        id: &str,
        revision: &str,
        by: ChangedBy<'_>,
    ) -> Result<Saved, SaveError> {
        let inner = Arc::clone(&self.inner);
        let id = id.to_owned();
        let revision = revision.to_owned();
        let editor = Editor::from(by);
        detached(async move { inner.remove(&id, &revision, editor.as_changed_by()).await }).await
    }
}

/// [`ChangedBy`] with its text owned, so that it can move into a task.
struct Editor {
    account_id: String,
    name: Option<String>,
}

impl Editor {
    fn from(by: ChangedBy<'_>) -> Self {
        Self {
            account_id: by.account_id.to_owned(),
            name: by.name.map(str::to_owned),
        }
    }

    fn as_changed_by(&self) -> ChangedBy<'_> {
        ChangedBy {
            account_id: &self.account_id,
            name: self.name.as_deref(),
        }
    }
}

/// Runs `change` as a task of its own and waits for it.
///
/// A request is dropped when its client goes away, and a dropped request stops where it is. For a
/// change that can be after the database has committed it and before the list in use has been
/// replaced, which would leave this server serving the old list (and building the next change from
/// it) until it restarts. A spawned task is not dropped with its request, so the change, the lock it
/// holds and the swap of the list all finish; only the answer is lost.
async fn detached<T: Send + 'static>(
    change: impl Future<Output = Result<T, SaveError>> + Send + 'static,
) -> Result<T, SaveError> {
    tokio::spawn(change).await.unwrap_or_else(|error| {
        tracing::error!(%error, "a change to the products did not run to its end");
        Err(SaveError::NotWritten)
    })
}

/// `product` as a row to store: its id, its kind, and its entry in the shape the file writes.
fn new_row(product: &Product) -> Result<NewRow, SaveError> {
    let entry = product.stored_entry().map_err(|error| {
        tracing::error!(%error, "a product could not be written as JSON");
        SaveError::NotWritten
    })?;
    Ok(NewRow {
        id: product.id.clone(),
        kind: product.kind,
        entry,
    })
}

/// Refuses a change made from a copy of `product` that is not the one now.
fn require_revision(product: &Product, revision: &str) -> Result<(), SaveError> {
    if ProductEntry::from(product).revision() == revision {
        Ok(())
    } else {
        Err(SaveError::Stale)
    }
}

fn position(products: &[Product], id: &str) -> Option<usize> {
    products.iter().position(|product| product.id == id)
}

#[cfg(test)]
// A failed `expect` or `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::expect_used, clippy::unwrap_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::{
        catalog_loader::catalog_from_rows,
        catalog_repository::{CatalogRow, MemoryCatalogRepository, RepositoryFuture},
        product_entry::field,
        products::ProductKind,
    };

    const SEED: &str = r#"{
      "projects": [{
        "id": "catalogue", "name": "Catalogue", "summary": "The catalogue.", "description": "d",
        "jira_projects": [{"project_key": "CAT"}],
        "products": [{"id": "web", "name": "Web", "description": "The web app.",
                      "context": {"repo": "Health-RI/web", "paths": ["README.md"]}}]
      }],
      "products": [{
        "id": "tool", "name": "Tool", "summary": "A tool.", "description": "d",
        "context": {"repo": "Health-RI/tool", "paths": ["README.md"]},
        "jira_projects": [{"project_key": "IMG"}]
      }]
    }"#;

    const EDITOR: ChangedBy<'static> = ChangedBy {
        account_id: "acc-1",
        name: Some("Ed Editor"),
    };

    fn owners() -> AllowedOwners {
        AllowedOwners::new(["Health-RI".to_owned()]).unwrap()
    }

    /// A repository that stores like the in-memory one but answers `apply` with `error`.
    struct Refusing {
        inner: MemoryCatalogRepository,
        error: fn() -> RepositoryError,
    }

    impl CatalogRepository for Refusing {
        fn rows(&self) -> RepositoryFuture<'_, Vec<CatalogRow>> {
            self.inner.rows()
        }
        fn apply(&self, _: RowChange, _: ProductChange) -> RepositoryFuture<'_, ()> {
            let error = (self.error)();
            Box::pin(async move { Err(error) })
        }
        fn changes(
            &self,
            offset: usize,
            limit: usize,
        ) -> RepositoryFuture<'_, (Vec<ProductChange>, usize)> {
            self.inner.changes(offset, limit)
        }
        fn forget_changes_before(&self, before: u64) -> RepositoryFuture<'_, usize> {
            self.inner.forget_changes_before(before)
        }
    }

    /// A repository whose `apply` waits for `gate` before it stores: a database that is slow to
    /// answer, so that a request can be dropped while it is still storing.
    struct Gated {
        inner: Arc<MemoryCatalogRepository>,
        gate: Arc<tokio::sync::Notify>,
    }

    impl CatalogRepository for Gated {
        fn rows(&self) -> RepositoryFuture<'_, Vec<CatalogRow>> {
            self.inner.rows()
        }
        fn apply(&self, change: RowChange, record: ProductChange) -> RepositoryFuture<'_, ()> {
            Box::pin(async move {
                self.gate.notified().await;
                self.inner.apply(change, record).await
            })
        }
        fn changes(
            &self,
            offset: usize,
            limit: usize,
        ) -> RepositoryFuture<'_, (Vec<ProductChange>, usize)> {
            self.inner.changes(offset, limit)
        }
        fn forget_changes_before(&self, before: u64) -> RepositoryFuture<'_, usize> {
            self.inner.forget_changes_before(before)
        }
    }

    fn store_over(repository: impl CatalogRepository + 'static) -> ProductStore {
        ProductStore::new(
            ProductCatalog::from_json(SEED).unwrap(),
            Arc::new(repository),
            owners(),
        )
        .unwrap()
    }

    fn entry_of(store: &ProductStore, id: &str) -> ProductEntry {
        store
            .entries()
            .into_iter()
            .find(|stored| stored.entry.id == id)
            .unwrap()
            .entry
    }

    /// The revision of `id` as a screen that has just read the list would send it back; empty for
    /// an id that is not there, which is refused before the revision is looked at.
    fn revision_of(store: &ProductStore, id: &str) -> String {
        store
            .entries()
            .into_iter()
            .find(|stored| stored.entry.id == id)
            .map_or_else(String::new, |stored| stored.revision)
    }

    struct Fixture {
        repository: Arc<MemoryCatalogRepository>,
        store: ProductStore,
    }

    impl Fixture {
        fn new() -> Self {
            let repository = Arc::new(
                MemoryCatalogRepository::holding(&ProductCatalog::from_json(SEED).unwrap())
                    .unwrap(),
            );
            let store = ProductStore::new(
                ProductCatalog::from_json(SEED).unwrap(),
                Arc::clone(&repository) as Arc<dyn CatalogRepository>,
                owners(),
            )
            .unwrap();
            Self { repository, store }
        }

        /// What is stored.
        async fn stored(&self) -> Vec<CatalogRow> {
            self.repository.rows().await.unwrap()
        }

        /// What a restart would serve: the catalog built from what is stored.
        async fn restarted(&self) -> ProductCatalog {
            catalog_from_rows(&self.stored().await).unwrap()
        }

        fn ids(&self) -> Vec<String> {
            self.store
                .entries()
                .into_iter()
                .map(|e| e.entry.id)
                .collect()
        }

        fn entry(&self, id: &str) -> ProductEntry {
            entry_of(&self.store, id)
        }
    }

    fn problem_field(result: Result<impl std::fmt::Debug, SaveError>) -> String {
        match result {
            Err(SaveError::Invalid(problems)) => problems[0].field.clone(),
            other => panic!("expected a refusal, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn a_saved_change_is_stored_and_in_use_and_is_read_again_after_a_restart() {
        let fx = Fixture::new();
        let mut entry = fx.entry("tool");
        entry.name = "Tool, renamed".to_owned();
        let mut second = entry.jira_projects[0].clone();
        second.project_key = "IMPL".to_owned();
        entry.jira_projects.push(second);

        let saved = fx
            .store
            .replace("tool", &revision_of(&fx.store, "tool"), entry, EDITOR)
            .await
            .unwrap();

        assert_eq!(saved.entry().unwrap().entry.name, "Tool, renamed");
        assert_eq!(
            fx.store.snapshot().get("tool").unwrap().name,
            "Tool, renamed"
        );
        let restarted = fx.restarted().await;
        let tool = restarted.get("tool").unwrap();
        assert_eq!(tool.name, "Tool, renamed");
        assert_eq!(tool.project_keys().collect::<Vec<_>>(), ["IMG", "IMPL"]);
    }

    #[tokio::test]
    async fn an_edited_entry_keeps_its_place_in_what_is_stored() {
        let fx = Fixture::new();
        let before: Vec<_> = fx.stored().await.into_iter().map(|r| r.position).collect();
        let mut entry = fx.entry("catalogue");
        entry.name = "Catalogue, renamed".to_owned();

        fx.store
            .replace(
                "catalogue",
                &revision_of(&fx.store, "catalogue"),
                entry,
                EDITOR,
            )
            .await
            .unwrap();

        let after: Vec<_> = fx.stored().await.into_iter().map(|r| r.position).collect();
        assert_eq!(before, after);
    }

    #[tokio::test]
    async fn every_change_is_recorded_with_who_made_it_in_the_same_call() {
        let fx = Fixture::new();
        let mut entry = fx.entry("tool");
        entry.name = "Renamed".to_owned();

        fx.store
            .replace("tool", &revision_of(&fx.store, "tool"), entry, EDITOR)
            .await
            .unwrap();
        fx.store
            .remove("tool", &revision_of(&fx.store, "tool"), EDITOR)
            .await
            .unwrap();

        let recent = fx.store.changes(1, 20).await.unwrap().items;
        assert_eq!(recent.len(), 2);
        assert_eq!(
            recent[0].action,
            crate::product_changes::ChangeAction::Removed
        );
        assert_eq!(
            recent[1].action,
            crate::product_changes::ChangeAction::Changed
        );
        assert_eq!(recent[1].fields, ["name"]);
        assert!(recent.iter().all(|c| c.editor == "acc-1"));
        assert!(
            recent
                .iter()
                .all(|c| c.editor_name.as_deref() == Some("Ed Editor"))
        );
    }

    #[tokio::test]
    async fn an_added_product_is_listed_after_the_projects_and_the_existing_products() {
        let fx = Fixture::new();
        let mut entry = fx.entry("tool");
        entry.id = "another".to_owned();

        fx.store.add(entry, EDITOR).await.unwrap();

        assert_eq!(fx.ids(), ["catalogue", "tool", "another"]);
        let restarted = fx.restarted().await;
        let ids: Vec<_> = restarted.all().iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["catalogue", "tool", "another"]);
    }

    #[tokio::test]
    async fn a_change_that_breaks_a_rule_stores_and_records_nothing_and_keeps_the_list() {
        let fx = Fixture::new();
        let before = fx.stored().await;
        let mut taken = fx.entry("tool");
        taken.id = "catalogue".to_owned();
        let mut no_board = fx.entry("tool");
        no_board.jira_projects.clear();

        assert_eq!(problem_field(fx.store.add(taken, EDITOR).await), field::ID);
        assert_eq!(
            problem_field(
                fx.store
                    .replace("tool", &revision_of(&fx.store, "tool"), no_board, EDITOR)
                    .await
            ),
            field::JIRA_PROJECTS
        );

        assert_eq!(fx.stored().await, before);
        assert_eq!(fx.ids(), ["catalogue", "tool"]);
        assert!(fx.store.changes(1, 20).await.unwrap().items.is_empty());
    }

    #[tokio::test]
    async fn renaming_one_onto_the_id_of_another_is_refused() {
        let fx = Fixture::new();
        let mut entry = fx.entry("tool");
        entry.id = "catalogue".to_owned();

        assert_eq!(
            problem_field(
                fx.store
                    .replace("tool", &revision_of(&fx.store, "tool"), entry, EDITOR)
                    .await
            ),
            field::ID
        );
    }

    #[tokio::test]
    async fn a_repository_outside_the_allowed_organisations_is_refused_and_nothing_is_stored() {
        let fx = Fixture::new();
        let before = fx.stored().await;
        let mut entry = fx.entry("tool");
        entry.repositories[0].repo = "Elsewhere/tool".to_owned();

        let field = problem_field(
            fx.store
                .replace("tool", &revision_of(&fx.store, "tool"), entry, EDITOR)
                .await,
        );

        assert_eq!(field, "repositories[0].repo");
        assert_eq!(fx.stored().await, before);
    }

    #[tokio::test]
    async fn replacing_or_removing_something_that_is_not_there_is_not_found() {
        let fx = Fixture::new();
        let entry = fx.entry("tool");

        assert!(matches!(
            fx.store
                .replace("nope", &revision_of(&fx.store, "nope"), entry, EDITOR)
                .await,
            Err(SaveError::NotFound)
        ));
        assert!(matches!(
            fx.store
                .remove("nope", &revision_of(&fx.store, "nope"), EDITOR)
                .await,
            Err(SaveError::NotFound)
        ));
    }

    #[tokio::test]
    async fn a_removed_product_is_gone_from_what_is_stored_and_the_list() {
        let fx = Fixture::new();

        fx.store
            .remove("tool", &revision_of(&fx.store, "tool"), EDITOR)
            .await
            .unwrap();

        assert_eq!(fx.ids(), ["catalogue"]);
        assert!(fx.stored().await.iter().all(|row| row.id != "tool"));
    }

    #[tokio::test]
    async fn the_last_product_can_be_removed_and_the_list_is_then_empty_after_a_restart_too() {
        let fx = Fixture::new();
        for id in ["tool", "catalogue"] {
            fx.store
                .remove(id, &revision_of(&fx.store, id), EDITOR)
                .await
                .unwrap();
        }

        assert!(fx.ids().is_empty());
        assert!(fx.stored().await.is_empty());
        assert!(fx.restarted().await.all().is_empty());
    }

    #[tokio::test]
    async fn an_empty_list_takes_its_first_entry() {
        let store = ProductStore::new(
            ProductCatalog::from_json("{}").unwrap(),
            Arc::new(MemoryCatalogRepository::default()),
            owners(),
        )
        .unwrap();
        let entry = {
            let full = ProductCatalog::from_json(SEED).unwrap();
            ProductEntry::from(full.get("tool").unwrap())
        };

        store.add(entry, EDITOR).await.unwrap();

        assert_eq!(store.entries().len(), 1);
    }

    #[tokio::test]
    async fn a_change_the_database_cannot_store_is_reported_and_the_list_in_use_does_not_change() {
        let store = store_over(Refusing {
            inner: MemoryCatalogRepository::default(),
            error: || RepositoryError::Unavailable("the database is down".into()),
        });
        let mut entry = entry_of(&store, "tool");
        entry.name = "Never saved".to_owned();

        let result = store
            .replace("tool", &revision_of(&store, "tool"), entry, EDITOR)
            .await;

        assert!(matches!(result, Err(SaveError::NotWritten)));
        assert_eq!(store.snapshot().get("tool").unwrap().name, "Tool");
    }

    #[tokio::test]
    async fn an_id_another_writer_took_meanwhile_is_refused_as_an_id_problem() {
        let store = store_over(Refusing {
            inner: MemoryCatalogRepository::default(),
            error: || RepositoryError::Conflict("another".to_owned()),
        });
        let mut entry = entry_of(&store, "tool");
        entry.id = "another".to_owned();

        let result = store.add(entry, EDITOR).await;

        assert_eq!(problem_field(result), field::ID);
        assert_eq!(store.entries().len(), 2);
    }

    #[tokio::test]
    async fn adding_past_the_bound_is_refused_on_the_whole_entry_and_nothing_is_stored() {
        let fx = Fixture::new();
        let template = ProductEntry {
            repositories: Vec::new(),
            ..fx.entry("tool")
        };
        for n in fx.ids().len()..crate::products::MAX_PRODUCTS {
            let mut entry = template.clone();
            entry.id = format!("extra-{n}");
            fx.store.add(entry, EDITOR).await.unwrap();
        }
        assert_eq!(fx.ids().len(), crate::products::MAX_PRODUCTS);

        let mut one_more = template;
        one_more.id = "one-more".to_owned();
        let result = fx.store.add(one_more, EDITOR).await;

        assert_eq!(problem_field(result), field::WHOLE_ENTRY);
        assert_eq!(fx.ids().len(), crate::products::MAX_PRODUCTS);
        assert_eq!(fx.stored().await.len(), crate::products::MAX_PRODUCTS);
    }

    #[tokio::test]
    async fn a_snapshot_taken_before_a_change_still_shows_the_list_it_was_taken_of() {
        let fx = Fixture::new();
        let before = fx.store.snapshot();

        fx.store
            .remove("tool", &revision_of(&fx.store, "tool"), EDITOR)
            .await
            .unwrap();

        assert!(before.get("tool").is_some());
        assert!(fx.store.snapshot().get("tool").is_none());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn saves_at_the_same_time_are_all_kept_stored_once_each_and_recorded() {
        let fx = Arc::new(Fixture::new());
        let saves: Vec<_> = (0..20)
            .map(|n| {
                let fx = Arc::clone(&fx);
                tokio::spawn(async move {
                    let mut entry = fx.entry("tool");
                    entry.id = format!("extra-{n}");
                    fx.store.add(entry, EDITOR).await.unwrap();
                })
            })
            .collect();
        for save in saves {
            save.await.unwrap();
        }

        assert_eq!(fx.ids().len(), 22);
        let stored = fx.stored().await;
        assert_eq!(stored.len(), 22);
        let mut positions: Vec<_> = stored.iter().map(|row| row.position).collect();
        positions.sort_unstable();
        positions.dedup();
        assert_eq!(positions.len(), 22, "every row has a position of its own");
        // One record per save, each reachable on some page.
        let first = fx.store.changes(1, 8).await.unwrap();
        let last = fx.store.changes(3, 8).await.unwrap();
        assert_eq!((first.total, first.items.len()), (20, 8));
        assert_eq!((last.total, last.items.len()), (20, 4));
    }

    #[test]
    fn stored_entries_that_list_a_repository_of_an_organisation_that_is_not_allowed_are_refused_at_start()
     {
        let catalog =
            ProductCatalog::from_json(&SEED.replace("Health-RI/tool", "Elsewhere/tool")).unwrap();

        let result = ProductStore::new(
            catalog,
            Arc::new(MemoryCatalogRepository::default()),
            owners(),
        );

        assert!(matches!(result, Err(ProductsError::OwnerNotAllowed { .. })));
    }

    #[test]
    fn every_entry_is_read_back_unchanged_from_what_an_edit_stores() {
        // An edit stores an entry in the shape of a products document. It may spell out what a
        // document leaves to a default (`"read": true`), so the stored text is not the document's,
        // but reading it back must give the very same entry, or saving without a change would
        // change one.
        let catalog = ProductCatalog::from_json(SEED).unwrap();

        for product in catalog.all() {
            let list = match product.kind {
                ProductKind::Project => "projects",
                ProductKind::Product => "products",
            };
            let document = serde_json::json!({ list: [product.stored_entry().unwrap()] });
            let again = ProductCatalog::from_json(&document.to_string()).unwrap();
            assert_eq!(
                ProductEntry::from(again.get(&product.id).unwrap()),
                ProductEntry::from(product),
                "{}",
                product.id
            );
        }
    }

    #[tokio::test]
    async fn a_change_whose_request_is_dropped_is_still_stored_and_served() {
        // The client goes away while the database is still storing the change. Dropping the request
        // must not leave the list in use behind what is stored (until a restart).
        let stored = Arc::new(
            MemoryCatalogRepository::holding(&ProductCatalog::from_json(SEED).unwrap()).unwrap(),
        );
        let gate = Arc::new(tokio::sync::Notify::new());
        let store = store_over(Gated {
            inner: Arc::clone(&stored),
            gate: Arc::clone(&gate),
        });
        let mut entry = entry_of(&store, "tool");
        entry.name = "Renamed".to_owned();

        let revision = revision_of(&store, "tool");
        let request = store.replace("tool", &revision, entry, EDITOR);
        let answered = tokio::time::timeout(std::time::Duration::from_millis(50), request).await;
        assert!(answered.is_err(), "the database has not answered yet");
        assert_eq!(store.snapshot().get("tool").unwrap().name, "Tool");

        gate.notify_one();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while store.snapshot().get("tool").unwrap().name != "Renamed" {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the change finished although its request was dropped");
        let rows = stored.rows().await.unwrap();
        assert!(
            rows.iter()
                .any(|row| row.id == "tool" && row.entry["name"] == "Renamed")
        );
    }
}
