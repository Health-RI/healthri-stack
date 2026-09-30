//! DCAT-AP / DCTERMS vocabulary IRIs used to build and interpret the federated dataset catalog.
//!
//! Deliberately not exhaustive — only what `federated-catalog-server`'s catalog-building and search
//! queries currently need. Add more as real query shapes need them, rather than pre-declaring
//! the whole vocabulary up front.

pub const DCAT_NS: &str = "http://www.w3.org/ns/dcat#";
pub const DCT_NS: &str = "http://purl.org/dc/terms/";

pub const DCAT_CATALOG_CLASS: &str = "http://www.w3.org/ns/dcat#Catalog";
pub const DCAT_DATASET_CLASS: &str = "http://www.w3.org/ns/dcat#Dataset";
pub const DCAT_DATASET_PREDICATE: &str = "http://www.w3.org/ns/dcat#dataset";
pub const DCAT_THEME: &str = "http://www.w3.org/ns/dcat#theme";

pub const DCT_TITLE: &str = "http://purl.org/dc/terms/title";
pub const DCT_DESCRIPTION: &str = "http://purl.org/dc/terms/description";
pub const DCT_PUBLISHER: &str = "http://purl.org/dc/terms/publisher";
pub const DCT_LICENSE: &str = "http://purl.org/dc/terms/license";
/// Points a federated result back at the dataset's origin FDP — added by `federated-catalog-server`
/// itself, not present in the source's own document.
pub const DCT_SOURCE: &str = "http://purl.org/dc/terms/source";
