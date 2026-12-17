//! Reads the products and projects out of the database when the server starts, and fills the
//! database from the seed file the first time.
//!
//! # The seed
//!
//! `products.json` (named by `PRODUCTS_SEED_FILE`) is a seed, not the truth: it is read only when
//! nothing is stored yet, checked by the same rules as ever, and stored. From then on the database
//! is what runs, and a change to the file changes nothing. A file that is wrong stops the server
//! before anything is stored, so a bad seed never leaves half a catalog behind. The file is not
//! even opened when something is stored already.
//!
//! # What is served
//!
//! The stored rows are put back together in the file's shape and handed to the same loader that
//! reads the file, so one set of rules (`products::ProductCatalog::from_json`) holds for what is
//! seeded and for what is stored. A stored row that breaks them (edited by hand in the database,
//! or written by an older version of the server) stops the server with the rule it breaks, the
//! same as a bad file would.

use std::path::Path;

use serde_json::{Value, json};

use crate::{
    catalog_repository::{CatalogRepository, CatalogRow, RepositoryError},
    products::{ProductCatalog, ProductKind, ProductsError},
};

/// The two lists of the products file, which is the shape a stored entry is kept in.
const PROJECTS_KEY: &str = "projects";
const PRODUCTS_KEY: &str = "products";
const ID_KEY: &str = "id";

#[derive(Debug, thiserror::Error)]
pub enum CatalogLoadError {
    #[error(transparent)]
    Repository(#[from] RepositoryError),
    #[error(
        "nothing is stored yet and the seed file {path} (PRODUCTS_SEED_FILE) could not be read: {source}"
    )]
    SeedUnreadable {
        path: String,
        source: std::io::Error,
    },
    #[error("the seed file (PRODUCTS_SEED_FILE) breaks a rule, so nothing was stored: {0}")]
    Seed(#[source] ProductsError),
    /// The file passed every rule yet could not be split into rows. Not reachable for a valid file;
    /// it has its own message so that, if it ever happens, it is not mistaken for a bad id.
    #[error("the seed file passed its checks but could not be split into rows: {0}")]
    SeedNotSplit(&'static str),
    #[error("the stored products and projects break a rule: {0}")]
    Stored(#[source] ProductsError),
}

/// The catalog the server runs on: what is stored, after storing `seed_file` first when nothing is.
///
/// # Errors
///
/// When the database cannot be read, when nothing is stored and the seed file cannot be read or
/// breaks a rule, or when a stored row breaks a rule. The server refuses to start on any of them.
pub async fn load_catalog(
    repository: &dyn CatalogRepository,
    seed_file: &Path,
) -> Result<ProductCatalog, CatalogLoadError> {
    let mut rows = repository.rows().await?;
    if rows.is_empty() {
        let text = tokio::fs::read_to_string(seed_file)
            .await
            .map_err(|source| CatalogLoadError::SeedUnreadable {
                path: seed_file.display().to_string(),
                source,
            })?;
        // Another server starting at the same moment may have stored the seed first; either way the
        // rows are read back, so this one runs on exactly what is stored.
        if repository.seed(seed_rows(&text)?).await? {
            tracing::info!("the catalog was empty and was filled from the seed file");
        } else {
            tracing::info!("the catalog was empty, and another server filled it first");
        }
        rows = repository.rows().await?;
    }
    catalog_from_rows(&rows)
}

/// The rows a products file is stored as: every project, then every product, in the file's order.
///
/// # Errors
///
/// [`CatalogLoadError::Seed`] when the file breaks a rule of [`ProductCatalog::from_json`].
pub fn seed_rows(text: &str) -> Result<Vec<CatalogRow>, CatalogLoadError> {
    // Checked as a whole first, so an entry that breaks a rule is refused with that rule's message.
    ProductCatalog::from_json(text).map_err(CatalogLoadError::Seed)?;
    let document: Value =
        serde_json::from_str(text).map_err(|error| CatalogLoadError::Seed(error.into()))?;
    let mut rows = Vec::new();
    for (kind, key) in [
        (ProductKind::Project, PROJECTS_KEY),
        (ProductKind::Product, PRODUCTS_KEY),
    ] {
        for entry in document
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let id = entry
                .get(ID_KEY)
                .and_then(Value::as_str)
                .ok_or(CatalogLoadError::SeedNotSplit("an entry has no id"))?;
            let position = i32::try_from(rows.len())
                .map_err(|_| CatalogLoadError::SeedNotSplit("there are too many entries"))?;
            rows.push(CatalogRow {
                id: id.to_owned(),
                kind,
                position,
                entry: entry.clone(),
            });
        }
    }
    Ok(rows)
}

/// The stored rows as a validated catalog.
///
/// # Errors
///
/// [`CatalogLoadError::Stored`] when they break a rule of [`ProductCatalog::from_json`], and when
/// there are none (the server cannot run with an empty list).
pub fn catalog_from_rows(rows: &[CatalogRow]) -> Result<ProductCatalog, CatalogLoadError> {
    let mut ordered: Vec<&CatalogRow> = rows.iter().collect();
    ordered.sort_by_key(|row| row.position);
    let entries = |kind: ProductKind| -> Vec<&Value> {
        ordered
            .iter()
            .filter(|row| row.kind == kind)
            .map(|row| &row.entry)
            .collect()
    };
    let document = json!({
        PROJECTS_KEY: entries(ProductKind::Project),
        PRODUCTS_KEY: entries(ProductKind::Product),
    });
    let text =
        serde_json::to_string(&document).map_err(|error| CatalogLoadError::Stored(error.into()))?;
    ProductCatalog::from_json(&text).map_err(CatalogLoadError::Stored)
}

#[cfg(test)]
// A failed `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::catalog_repository::MemoryCatalogRepository;

    const SEED: &str = r#"{"projects": [
        {"id": "gamma", "name": "Gamma", "summary": "s", "description": "d",
         "jira_projects": [{"project_key": "IMPL"}],
         "products": [{"id": "web", "name": "Gamma web", "description": "d",
                       "context": {"repo": "acme/gamma-web", "paths": ["README.md"]}}]}
    ], "products": [
        {"id": "alpha", "name": "Alpha", "summary": "s", "description": "d",
         "jira_projects": [{"project_key": "IMPL"}]},
        {"id": "beta", "name": "Beta", "summary": "s", "description": "d",
         "jira_projects": [{"project_key": "FDP"}]}
    ]}"#;

    /// A seed file in a folder that is removed when the test ends.
    fn seed_file(text: &str) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("products.json");
        std::fs::write(&path, text).unwrap();
        (dir, path)
    }

    fn ids(catalog: &ProductCatalog) -> Vec<&str> {
        catalog
            .all()
            .iter()
            .map(|product| product.id.as_str())
            .collect()
    }

    #[tokio::test]
    async fn an_empty_database_is_filled_from_the_seed_and_served() {
        let repository = MemoryCatalogRepository::default();
        let (_dir, path) = seed_file(SEED);

        let catalog = load_catalog(&repository, &path).await.unwrap();

        assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
        assert_eq!(repository.rows().await.unwrap().len(), 3);
    }

    #[tokio::test]
    async fn what_is_stored_is_served_and_the_seed_file_is_not_even_opened() {
        let repository = MemoryCatalogRepository::default();
        let (_dir, path) = seed_file(SEED);
        load_catalog(&repository, &path).await.unwrap();

        // A path that does not exist: only a server that opens the seed again would notice.
        let catalog = load_catalog(&repository, Path::new("/nonexistent/products.json"))
            .await
            .unwrap();

        assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
    }

    #[tokio::test]
    async fn a_changed_seed_file_changes_nothing_once_something_is_stored() {
        let repository = MemoryCatalogRepository::default();
        let (_dir, path) = seed_file(SEED);
        load_catalog(&repository, &path).await.unwrap();
        let (_other, other_path) = seed_file(
            r#"{"products": [{"id": "other", "name": "Other", "summary": "s", "description": "d",
                "jira_projects": [{"project_key": "CAT"}]}]}"#,
        );

        let catalog = load_catalog(&repository, &other_path).await.unwrap();

        assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
    }

    #[test]
    fn projects_come_before_products_whatever_their_positions() {
        let mut rows = seed_rows(SEED).unwrap();
        // The product `alpha` now sorts before the project `gamma`.
        rows[0].position = 10;
        rows[1].position = 1;
        rows[2].position = 2;

        let catalog = catalog_from_rows(&rows).unwrap();

        assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
    }

    #[test]
    fn products_keep_the_order_of_their_positions() {
        let mut rows = seed_rows(SEED).unwrap();
        rows[1].position = 5;
        rows[2].position = 3;

        let catalog = catalog_from_rows(&rows).unwrap();

        assert_eq!(ids(&catalog), ["gamma", "beta", "alpha"]);
    }

    #[tokio::test]
    async fn an_empty_database_and_a_missing_seed_file_stop_the_server_naming_the_variable() {
        let repository = MemoryCatalogRepository::default();

        let error = load_catalog(&repository, Path::new("/nonexistent/products.json"))
            .await
            .unwrap_err();

        assert!(matches!(error, CatalogLoadError::SeedUnreadable { .. }));
        assert!(error.to_string().contains("PRODUCTS_SEED_FILE"));
    }

    #[tokio::test]
    async fn a_seed_that_breaks_a_rule_stores_nothing() {
        let repository = MemoryCatalogRepository::default();
        // The same id twice: the second entry is the one that breaks the rule.
        let (_dir, path) = seed_file(
            r#"{"products": [
                {"id": "alpha", "name": "A", "summary": "s", "description": "d",
                 "jira_projects": [{"project_key": "IMPL"}]},
                {"id": "alpha", "name": "B", "summary": "s", "description": "d",
                 "jira_projects": [{"project_key": "IMPL"}]}]}"#,
        );

        let error = load_catalog(&repository, &path).await.unwrap_err();

        assert!(matches!(
            error,
            CatalogLoadError::Seed(ProductsError::DuplicateId(_))
        ));
        assert!(repository.rows().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn an_empty_seed_stops_the_server_because_it_cannot_run_without_products() {
        let repository = MemoryCatalogRepository::default();
        let (_dir, path) = seed_file(r#"{"projects": [], "products": []}"#);

        let error = load_catalog(&repository, &path).await.unwrap_err();

        assert!(matches!(
            error,
            CatalogLoadError::Seed(ProductsError::Empty)
        ));
    }

    #[tokio::test]
    async fn a_stored_row_that_breaks_a_rule_stops_the_server_with_that_rule() {
        let repository = MemoryCatalogRepository::default();
        // As a hand edit in the database would leave it: no Jira project to write tickets to.
        let broken = CatalogRow {
            id: "alpha".to_owned(),
            kind: ProductKind::Product,
            position: 0,
            entry: serde_json::json!({
                "id": "alpha", "name": "Alpha", "summary": "s", "description": "d",
                "jira_projects": []
            }),
        };
        repository.seed(vec![broken]).await.unwrap();

        let error = load_catalog(&repository, Path::new("/unused"))
            .await
            .unwrap_err();

        assert!(matches!(error, CatalogLoadError::Stored(_)));
    }

    #[tokio::test]
    async fn a_stored_row_with_a_field_this_server_does_not_know_is_refused() {
        // What an entry written before a field was removed looks like (`issue_types` was removed in
        // IMPL-364): the file's rules refuse an unknown field, and so do stored rows.
        let repository = MemoryCatalogRepository::default();
        let old = CatalogRow {
            id: "alpha".to_owned(),
            kind: ProductKind::Product,
            position: 0,
            entry: serde_json::json!({
                "id": "alpha", "name": "Alpha", "summary": "s", "description": "d",
                "jira_projects": [{"project_key": "IMPL", "issue_types": {"task": "Task"}}]
            }),
        };
        repository.seed(vec![old]).await.unwrap();

        let error = load_catalog(&repository, Path::new("/unused"))
            .await
            .unwrap_err();

        assert!(matches!(error, CatalogLoadError::Stored(_)));
    }

    #[test]
    fn the_seed_rows_keep_each_entry_as_the_file_wrote_it() {
        let rows = seed_rows(SEED).unwrap();

        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].kind, ProductKind::Project);
        assert_eq!(rows[0].entry["products"][0]["id"], "web");
        assert_eq!(rows[2].entry["jira_projects"][0]["project_key"], "FDP");
        assert_eq!(
            rows.iter().map(|row| row.position).collect::<Vec<_>>(),
            [0, 1, 2]
        );
    }
}
