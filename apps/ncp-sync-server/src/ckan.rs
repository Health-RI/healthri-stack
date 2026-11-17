//! A client for the two CKAN calls this service needs: the ids of every public dataset, and one
//! dataset as HealthDCAT-AP Turtle (rendered by ckanext-dcat's `euro_health_dcat_ap` profile).
//!
//! Kept as a [`Source`] but not wired into `main`: the service reads from Piveau
//! ([`crate::piveau`]). The listing is all-or-nothing: the caller reads a dataset missing from it as deleted, so a
//! listing that may be incomplete is an error, never a shorter list.

use std::time::Duration;

use reqwest::StatusCode;
use serde::Deserialize;
use url::Url;
use uuid::Uuid;

use crate::source::{Source, SourceError};

/// Datasets per `package_search` page; CKAN's own default maximum.
const PAGE_SIZE: usize = 1000;
const PACKAGE_SEARCH: [&str; 4] = ["api", "3", "action", "package_search"];
/// Only `dcat:Dataset`s: leaves out what other dataset types (such as `dataset_series`) add.
const DATASETS_ONLY: &str = "dataset_type:dataset";
/// Sorted by id, so paging can't skip or repeat a dataset while nothing changes.
const SORT_BY_ID: &str = "id asc";
const ID_FIELD: &str = "id";
const DATASET_PATH: &str = "dataset";
const TURTLE_EXTENSION: &str = "ttl";
const PROFILES_PARAM: &str = "profiles";
const HEALTH_DCAT_AP_PROFILE: &str = "euro_health_dcat_ap";

/// Why a CKAN call failed. Never carries a URL or a body.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("the request to CKAN could not be completed")]
    Transport(#[source] reqwest::Error),
    #[error("CKAN answered {0}")]
    Status(StatusCode),
    #[error("CKAN sent a response this client could not read")]
    Decode(#[source] reqwest::Error),
    #[error("CKAN reported the search as unsuccessful")]
    Unsuccessful,
    #[error("the listing changed while it was read ({expected} datasets announced, {got} read)")]
    Incomplete { expected: usize, got: usize },
}

/// The client. Cheap to clone.
#[derive(Debug, Clone)]
pub struct Ckan {
    http: reqwest::Client,
    base_url: Url,
}

impl Ckan {
    /// A client for the CKAN at `base_url`.
    ///
    /// # Errors
    ///
    /// Fails if `base_url` can't have a path or the HTTP client can't be built.
    pub fn new(base_url: Url, timeout: Duration) -> anyhow::Result<Self> {
        anyhow::ensure!(
            !base_url.cannot_be_a_base(),
            "the CKAN base URL must be an http(s) URL"
        );
        let http = reqwest::Client::builder().timeout(timeout).build()?;
        Ok(Self { http, base_url })
    }

    /// The ids of every public, active dataset.
    ///
    /// # Errors
    ///
    /// Fails if any page fails, or if the pages together don't add up to the count CKAN
    /// announced (the catalogue changed while it was read).
    pub async fn dataset_ids(&self) -> Result<Vec<Uuid>, Error> {
        let mut ids = Vec::new();
        loop {
            let mut url = self.url(&PACKAGE_SEARCH);
            url.query_pairs_mut()
                .append_pair("fq", DATASETS_ONLY)
                .append_pair("fl", ID_FIELD)
                .append_pair("sort", SORT_BY_ID)
                .append_pair("rows", &PAGE_SIZE.to_string())
                .append_pair("start", &ids.len().to_string());
            let page: SearchResponse = self.get(url).await?.json().await.map_err(decode)?;
            if !page.success {
                return Err(Error::Unsuccessful);
            }
            let page_len = page.result.results.len();
            ids.extend(page.result.results.into_iter().map(|dataset| dataset.id));
            if page_len < PAGE_SIZE {
                return if ids.len() == page.result.count {
                    Ok(ids)
                } else {
                    Err(Error::Incomplete {
                        expected: page.result.count,
                        got: ids.len(),
                    })
                };
            }
        }
    }

    /// One dataset as HealthDCAT-AP Turtle, or `None` if CKAN doesn't have it (any more).
    ///
    /// # Errors
    ///
    /// Fails if the request fails for another reason.
    pub async fn dataset_turtle(&self, id: Uuid) -> Result<Option<String>, Error> {
        let file = format!("{id}.{TURTLE_EXTENSION}");
        let mut url = self.url(&[DATASET_PATH, &file]);
        url.query_pairs_mut()
            .append_pair(PROFILES_PARAM, HEALTH_DCAT_AP_PROFILE);
        match self.get(url).await {
            Ok(response) => response.text().await.map(Some).map_err(decode),
            Err(Error::Status(StatusCode::NOT_FOUND)) => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn url(&self, segments: &[&str]) -> Url {
        let mut url = self.base_url.clone();
        // `new` checked the URL can have a path, so this branch is always taken.
        if let Ok(mut path) = url.path_segments_mut() {
            path.pop_if_empty().extend(segments);
        }
        url
    }

    async fn get(&self, url: Url) -> Result<reqwest::Response, Error> {
        let response = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|error| Error::Transport(error.without_url()))?;
        if response.status().is_success() {
            Ok(response)
        } else {
            Err(Error::Status(response.status()))
        }
    }
}

impl Source for Ckan {
    async fn dataset_ids(&self) -> Result<Vec<String>, SourceError> {
        let ids = Self::dataset_ids(self).await?;
        Ok(ids.iter().map(Uuid::to_string).collect())
    }

    async fn dataset_turtle(&self, id: &str) -> Result<Option<String>, SourceError> {
        // CKAN's ids are UUIDs, so anything else isn't one of its datasets.
        let Ok(id) = id.parse() else {
            return Ok(None);
        };
        Ok(Self::dataset_turtle(self, id).await?)
    }
}

fn decode(error: reqwest::Error) -> Error {
    Error::Decode(error.without_url())
}

#[derive(Debug, Deserialize)]
struct SearchResponse {
    success: bool,
    result: SearchResult,
}

#[derive(Debug, Deserialize)]
struct SearchResult {
    count: usize,
    results: Vec<DatasetId>,
}

#[derive(Debug, Deserialize)]
struct DatasetId {
    id: Uuid,
}
