//! The products document, as the entries the API takes.

use po_box_server::{
    product_entry::ProductEntry,
    products::{ProductCatalog, ProductsError},
};

/// The entries of `text`, in the order they are added: every project, then every product, each as
/// the file lists them.
///
/// The document is held to the server's own rules first (`ProductCatalog::from_json`), so a file
/// that the server would refuse is refused here, before anything is sent.
///
/// # Errors
///
/// When `text` is not a valid products document.
pub fn entries_from(text: &str) -> Result<Vec<ProductEntry>, ProductsError> {
    let catalog = ProductCatalog::from_json(text)?;
    Ok(catalog.all().iter().map(ProductEntry::from).collect())
}

#[cfg(test)]
// A failed `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use po_box_server::products::ProductKind;

    use super::*;

    const COMMITTED: &str = include_str!("../products.json");

    #[test]
    fn the_committed_file_is_valid_and_lists_projects_before_products() {
        let entries = entries_from(COMMITTED).unwrap();

        assert!(!entries.is_empty());
        let first_product = entries
            .iter()
            .position(|entry| entry.kind == ProductKind::Product)
            .unwrap_or(entries.len());
        assert!(
            entries[first_product..]
                .iter()
                .all(|entry| entry.kind == ProductKind::Product),
            "a project comes after a product"
        );
    }

    #[test]
    fn every_id_of_the_committed_file_is_used_once() {
        let entries = entries_from(COMMITTED).unwrap();

        let mut ids: Vec<_> = entries.iter().map(|entry| entry.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), entries.len());
    }

    #[test]
    fn a_file_the_server_would_refuse_is_refused_before_anything_is_sent() {
        let twice = r#"{"products": [
            {"id": "a", "name": "A", "summary": "s", "description": "d",
             "jira_projects": [{"project_key": "IMPL"}]},
            {"id": "a", "name": "B", "summary": "s", "description": "d",
             "jira_projects": [{"project_key": "IMPL"}]}
        ]}"#;

        let error = entries_from(twice).unwrap_err();

        assert!(error.to_string().contains("more than once"));
    }
}
