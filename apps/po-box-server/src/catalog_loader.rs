//! Reads the products and projects out of the database when the server starts.
//!
//! # What is served
//!
//! The stored rows are put back together in the shape of a products document and handed to the
//! loader that reads such a document, so one set of rules (`products::ProductCatalog::from_json`)
//! holds for what is stored and for what is added through `product_admin`. A stored row that breaks
//! them (edited by hand in the database, or written by an older version of the server) stops the
//! server with the rule it breaks.
//!
//! # An empty database
//!
//! Nothing fills the database when the server starts: a new environment has no products until an
//! editor adds them in PO Box (or `tools/po-box-seed` does, through the same API). The server runs
//! without any; there is just nothing to write tickets for yet.

use serde_json::{Value, json};

use crate::{
    catalog_repository::{CatalogRepository, CatalogRow, RepositoryError},
    products::{ProductCatalog, ProductKind, ProductsError},
};

/// The two lists of a products document, which is the shape a stored entry is kept in.
const PROJECTS_KEY: &str = "projects";
const PRODUCTS_KEY: &str = "products";

#[derive(Debug, thiserror::Error)]
pub enum CatalogLoadError {
    #[error(transparent)]
    Repository(#[from] RepositoryError),
    #[error("the stored products and projects break a rule: {0}")]
    Stored(#[source] ProductsError),
}

/// The catalog the server runs on: what is stored, which may be nothing.
///
/// # Errors
///
/// When the database cannot be read, or when a stored row breaks a rule. The server refuses to
/// start on either.
pub async fn load_catalog(
    repository: &dyn CatalogRepository,
) -> Result<ProductCatalog, CatalogLoadError> {
    catalog_from_rows(&repository.rows().await?)
}

/// The stored rows as a validated catalog.
///
/// # Errors
///
/// [`CatalogLoadError::Stored`] when they break a rule of [`ProductCatalog::from_json`].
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
    use serde_json::json;

    use super::*;
    use crate::catalog_repository::MemoryCatalogRepository;

    const CATALOG: &str = r#"{"projects": [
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

    fn ids(catalog: &ProductCatalog) -> Vec<&str> {
        catalog
            .all()
            .iter()
            .map(|product| product.id.as_str())
            .collect()
    }

    fn row(id: &str, kind: ProductKind, position: i32, entry: Value) -> CatalogRow {
        CatalogRow {
            id: id.to_owned(),
            kind,
            position,
            entry,
        }
    }

    #[tokio::test]
    async fn an_empty_database_gives_an_empty_catalog_and_stores_nothing() {
        let repository = MemoryCatalogRepository::default();

        let catalog = load_catalog(&repository).await.unwrap();

        assert!(catalog.all().is_empty());
        assert!(repository.rows().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn what_is_stored_is_served_projects_first_each_by_position() {
        let repository =
            MemoryCatalogRepository::holding(&ProductCatalog::from_json(CATALOG).unwrap()).unwrap();

        let catalog = load_catalog(&repository).await.unwrap();

        assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
    }

    #[test]
    fn rows_are_put_back_by_position_whatever_order_they_come_in() {
        let entry = |id: &str| {
            json!({"id": id, "name": id, "summary": "s", "description": "d",
            "jira_projects": [{"project_key": "IMPL"}]})
        };
        let rows = [
            row("beta", ProductKind::Product, 2, entry("beta")),
            row("alpha", ProductKind::Product, 1, entry("alpha")),
        ];

        let catalog = catalog_from_rows(&rows).unwrap();

        assert_eq!(ids(&catalog), ["alpha", "beta"]);
    }

    #[test]
    fn a_stored_row_that_breaks_a_rule_stops_the_server_with_that_rule() {
        // As a hand edit in the database would leave it: no Jira project to write tickets to.
        let broken = json!({"id": "alpha", "name": "Alpha", "summary": "s", "description": "d",
            "jira_projects": []});

        let error =
            catalog_from_rows(&[row("alpha", ProductKind::Product, 0, broken)]).unwrap_err();

        assert!(matches!(error, CatalogLoadError::Stored(_)));
    }

    #[test]
    fn a_stored_row_with_a_field_this_server_does_not_know_is_refused() {
        // What an entry written before a field was removed looks like (`issue_types` was removed in
        // IMPL-364): the rules refuse an unknown field, and so do stored rows.
        let old = json!({"id": "alpha", "name": "Alpha", "summary": "s", "description": "d",
            "jira_projects": [{"project_key": "IMPL", "issue_types": {"task": "Task"}}]});

        let error = catalog_from_rows(&[row("alpha", ProductKind::Product, 0, old)]).unwrap_err();

        assert!(matches!(error, CatalogLoadError::Stored(_)));
    }
}
