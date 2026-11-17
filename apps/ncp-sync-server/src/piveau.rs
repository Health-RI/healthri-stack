//! A client for the two Piveau hub-repo calls this service needs: the ids of every dataset in the
//! configured catalogues, and one dataset as Turtle.
//!
//! Checked against hub-repo at HealthData@EU Release 8 (`hdeu-hub-repo`), whose read routes need
//! no API key:
//!
//! - `GET /catalogues/{id}/datasets?valueType=identifiers&limit=…&offset=…` answers a JSON array
//!   of dataset ids, ordered by dataset URI, at most 5000 per page, and `404` for an unknown
//!   catalogue. There is no total to check the pages against, so a catalogue under 5000 datasets
//!   is read in one request, and any failed page fails the whole listing.
//! - `GET /datasets/{id}` with `Accept: text/turtle` answers the dataset's graph without
//!   hub-repo's own catalogue record (so a hash only changes with the dataset itself), and `404`
//!   for an unknown id.
//!
//! The listing is all-or-nothing: the caller reads a dataset missing from it as deleted, so an
//! unknown catalogue or a failed page is an error, never a shorter list.

use std::collections::BTreeSet;
use std::time::Duration;

use reqwest::StatusCode;
use reqwest::header::{ACCEPT, CONTENT_TYPE};
use url::Url;

use crate::source::{Source, SourceError};

/// Datasets per listing page: hub-repo's maximum `limit`.
const PAGE_SIZE: usize = 5000;
const CATALOGUES: &str = "catalogues";
const DATASETS: &str = "datasets";
const VALUE_TYPE_PARAM: &str = "valueType";
/// Asks the listing for bare dataset ids rather than URIs or metadata.
const VALUE_TYPE_IDENTIFIERS: &str = "identifiers";
const LIMIT_PARAM: &str = "limit";
const OFFSET_PARAM: &str = "offset";
const TURTLE: &str = "text/turtle";

/// Why a Piveau call failed. Never carries a URL or a body.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("the request to Piveau could not be completed")]
    Transport(#[source] reqwest::Error),
    #[error("Piveau answered {0}")]
    Status(StatusCode),
    #[error("Piveau sent a response this client could not read")]
    Decode(#[source] reqwest::Error),
    #[error("catalogue {0} does not exist in Piveau")]
    UnknownCatalogue(String),
    #[error("Piveau answered with {0} instead of Turtle")]
    NotTurtle(String),
}

/// The client. Cheap to clone.
#[derive(Debug, Clone)]
pub struct Piveau {
    http: reqwest::Client,
    base_url: Url,
    catalogue_ids: Vec<String>,
}

impl Piveau {
    /// A client for the hub-repo API at `base_url` (the URL its `/catalogues` and `/datasets`
    /// paths hang off), reading the catalogues `catalogue_ids`.
    ///
    /// # Errors
    ///
    /// Fails if `base_url` can't have a path, no catalogue is given, or the HTTP client can't be
    /// built.
    pub fn new(
        base_url: Url,
        catalogue_ids: Vec<String>,
        timeout: Duration,
    ) -> anyhow::Result<Self> {
        anyhow::ensure!(
            !base_url.cannot_be_a_base(),
            "the Piveau base URL must be an http(s) URL"
        );
        anyhow::ensure!(
            !catalogue_ids.is_empty() && catalogue_ids.iter().all(|id| !id.is_empty()),
            "at least one Piveau catalogue id is needed, and none may be empty"
        );
        let http = reqwest::Client::builder().timeout(timeout).build()?;
        Ok(Self {
            http,
            base_url,
            catalogue_ids,
        })
    }

    /// The ids of every dataset in the configured catalogues, without duplicates.
    ///
    /// # Errors
    ///
    /// Fails if any catalogue is unknown or any page fails.
    pub async fn dataset_ids(&self) -> Result<Vec<String>, Error> {
        let mut seen = BTreeSet::new();
        let mut ids = Vec::new();
        for catalogue_id in &self.catalogue_ids {
            for id in self.catalogue_dataset_ids(catalogue_id).await? {
                if seen.insert(id.clone()) {
                    ids.push(id);
                }
            }
        }
        Ok(ids)
    }

    async fn catalogue_dataset_ids(&self, catalogue_id: &str) -> Result<Vec<String>, Error> {
        let mut ids = Vec::new();
        loop {
            let mut url = self.url(&[CATALOGUES, catalogue_id, DATASETS]);
            url.query_pairs_mut()
                .append_pair(VALUE_TYPE_PARAM, VALUE_TYPE_IDENTIFIERS)
                .append_pair(LIMIT_PARAM, &PAGE_SIZE.to_string())
                .append_pair(OFFSET_PARAM, &ids.len().to_string());
            let page: Vec<String> = match self.get(url, None).await {
                Ok(response) => response.json().await.map_err(decode)?,
                Err(Error::Status(StatusCode::NOT_FOUND)) => {
                    return Err(Error::UnknownCatalogue(catalogue_id.to_owned()));
                }
                Err(error) => return Err(error),
            };
            let page_len = page.len();
            ids.extend(page);
            if page_len < PAGE_SIZE {
                return Ok(ids);
            }
        }
    }

    /// One dataset as Turtle, or `None` if Piveau doesn't have it (any more).
    ///
    /// # Errors
    ///
    /// Fails if the request fails for another reason, or the answer isn't Turtle.
    pub async fn dataset_turtle(&self, id: &str) -> Result<Option<String>, Error> {
        let url = self.url(&[DATASETS, id]);
        let response = match self.get(url, Some(TURTLE)).await {
            Ok(response) => response,
            Err(Error::Status(StatusCode::NOT_FOUND)) => return Ok(None),
            Err(error) => return Err(error),
        };
        let content_type = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        if !content_type.starts_with(TURTLE) {
            return Err(Error::NotTurtle(content_type));
        }
        response.text().await.map(Some).map_err(decode)
    }

    fn url(&self, segments: &[&str]) -> Url {
        let mut url = self.base_url.clone();
        // `new` checked the URL can have a path, so this branch is always taken.
        if let Ok(mut path) = url.path_segments_mut() {
            path.pop_if_empty().extend(segments);
        }
        url
    }

    async fn get(&self, url: Url, accept: Option<&str>) -> Result<reqwest::Response, Error> {
        let mut request = self.http.get(url);
        if let Some(accept) = accept {
            request = request.header(ACCEPT, accept);
        }
        let response = request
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

impl Source for Piveau {
    async fn dataset_ids(&self) -> Result<Vec<String>, SourceError> {
        Ok(Self::dataset_ids(self).await?)
    }

    async fn dataset_turtle(&self, id: &str) -> Result<Option<String>, SourceError> {
        Ok(Self::dataset_turtle(self, id).await?)
    }
}

fn decode(error: reqwest::Error) -> Error {
    Error::Decode(error.without_url())
}
