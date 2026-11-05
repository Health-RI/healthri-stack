//! The in-memory content store, loaded once at startup from the content directory.
//!
//! Loading is all-or-nothing and strict: a missing language, a file that doesn't match the model
//! in [`crate::model`], two pages claiming the same path, or a file filed under the wrong
//! language is a startup error, so a content problem never surfaces as a half-working site.
//! The content is small and read-only, so everything is held in memory behind `Arc`s and served
//! without further I/O.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::de::DeserializeOwned;

use crate::model::{Language, Page, ServiceOverview, Site};

const SITE_DIR: &str = "site";
const PAGES_DIR: &str = "pages";
const SERVICES_DIR: &str = "services";
const NOT_FOUND_DIR: &str = "not-found";
const CONTENT_FILE_EXTENSION: &str = "json";

#[derive(Debug, thiserror::Error)]
pub enum ContentError {
    #[error("cannot read {path}: {source}")]
    Io {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error("{path} does not match the content model: {source}")]
    Parse {
        path: PathBuf,
        source: serde_json::Error,
    },
    #[error("{0}")]
    Invalid(String),
}

#[derive(Debug)]
pub struct ContentStore {
    sites: HashMap<Language, Arc<Site>>,
    services: HashMap<Language, Arc<ServiceOverview>>,
    not_found: HashMap<Language, Arc<Page>>,
    pages: HashMap<(Language, String), Arc<Page>>,
}

impl ContentStore {
    /// Loads every language's site chrome, services overview and pages from `dir`.
    ///
    /// # Errors
    ///
    /// Returns an error if any file is missing, unreadable or doesn't match the content model,
    /// if a file's own language disagrees with where it is stored, or if two pages in one
    /// language share a path.
    pub fn load(dir: &Path) -> Result<Self, ContentError> {
        let mut sites = HashMap::new();
        let mut services = HashMap::new();
        let mut not_found = HashMap::new();
        let mut pages = HashMap::new();

        for lang in Language::ALL {
            let file = format!("{}.{CONTENT_FILE_EXTENSION}", lang.code());

            let site: Site = read_json(&dir.join(SITE_DIR).join(&file))?;
            ensure_language(&dir.join(SITE_DIR).join(&file), lang, site.lang)?;
            sites.insert(lang, Arc::new(site));

            let overview: ServiceOverview = read_json(&dir.join(SERVICES_DIR).join(&file))?;
            ensure_language(&dir.join(SERVICES_DIR).join(&file), lang, overview.lang)?;
            services.insert(lang, Arc::new(overview));

            let missing: Page = read_json(&dir.join(NOT_FOUND_DIR).join(&file))?;
            ensure_language(&dir.join(NOT_FOUND_DIR).join(&file), lang, missing.lang)?;
            not_found.insert(lang, Arc::new(missing));

            let pages_dir = dir.join(PAGES_DIR).join(lang.code());
            let entries = fs::read_dir(&pages_dir).map_err(|source| ContentError::Io {
                path: pages_dir.clone(),
                source,
            })?;
            for entry in entries {
                let path = entry
                    .map_err(|source| ContentError::Io {
                        path: pages_dir.clone(),
                        source,
                    })?
                    .path();
                if path.extension().and_then(|ext| ext.to_str()) != Some(CONTENT_FILE_EXTENSION) {
                    continue;
                }
                let page: Page = read_json(&path)?;
                ensure_language(&path, lang, page.lang)?;
                let key = (lang, page.path.clone());
                if pages.insert(key, Arc::new(page)).is_some() {
                    return Err(ContentError::Invalid(format!(
                        "{} defines a path that another {} page already has",
                        path.display(),
                        lang.code()
                    )));
                }
            }
        }

        Ok(Self {
            sites,
            services,
            not_found,
            pages,
        })
    }

    /// The site chrome for `lang`. Every language is loaded, so this always has an answer.
    #[must_use]
    pub fn site(&self, lang: Language) -> Option<Arc<Site>> {
        self.sites.get(&lang).cloned()
    }

    /// The services overview for `lang`.
    #[must_use]
    pub fn services(&self, lang: Language) -> Option<Arc<ServiceOverview>> {
        self.services.get(&lang).cloned()
    }

    /// What to show, in `lang`, for a path with no page behind it.
    #[must_use]
    pub fn not_found(&self, lang: Language) -> Option<Arc<Page>> {
        self.not_found.get(&lang).cloned()
    }

    /// The page at `path` in `lang`, tolerating a trailing slash.
    #[must_use]
    pub fn page(&self, lang: Language, path: &str) -> Option<Arc<Page>> {
        self.pages.get(&(lang, normalize_path(path))).cloned()
    }

    /// The number of pages held, across languages.
    #[must_use]
    pub fn page_count(&self) -> usize {
        self.pages.len()
    }

    /// Every page, in no particular order.
    pub fn pages(&self) -> impl Iterator<Item = &Arc<Page>> {
        self.pages.values()
    }
}

/// Removes a trailing slash from every path but the root (`/services/` and `/services` are the
/// same page; `/` stays `/`).
fn normalize_path(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        "/".to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, ContentError> {
    let bytes = fs::read(path).map_err(|source| ContentError::Io {
        path: path.to_owned(),
        source,
    })?;
    serde_json::from_slice(&bytes).map_err(|source| ContentError::Parse {
        path: path.to_owned(),
        source,
    })
}

fn ensure_language(path: &Path, expected: Language, actual: Language) -> Result<(), ContentError> {
    if expected == actual {
        Ok(())
    } else {
        Err(ContentError::Invalid(format!(
            "{} is stored under {} but declares itself {}",
            path.display(),
            expected.code(),
            actual.code()
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_trailing_slashes_but_keeps_the_root() {
        assert_eq!(normalize_path("/services/"), "/services");
        assert_eq!(normalize_path("/services"), "/services");
        assert_eq!(normalize_path("/"), "/");
        assert_eq!(normalize_path(""), "/");
    }
}
