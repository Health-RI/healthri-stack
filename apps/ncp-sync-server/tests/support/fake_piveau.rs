//! `tools/piveau-mock`, started for one test. Datasets go into one catalogue, [`CATALOGUE`],
//! unless a test adds more through the handle it derefs to.

use std::ops::Deref;

use piveau_mock::Mock;
use url::Url;
use uuid::Uuid;

/// The catalogue the sync under test reads.
pub const CATALOGUE: &str = "test-catalogue";

pub struct FakePiveau {
    base_url: Url,
    mock: Mock,
}

impl FakePiveau {
    pub async fn start() -> Self {
        let (base_url, mock) = piveau_mock::spawn().await.unwrap();
        mock.add_catalogue(CATALOGUE);
        Self { base_url, mock }
    }

    pub fn base_url(&self) -> Url {
        self.base_url.clone()
    }

    /// Adds or replaces an (empty) dataset in another catalogue than [`CATALOGUE`].
    pub fn mock_put_other(&self, catalogue_id: &str, id: &str) {
        self.mock.put(catalogue_id, id, "");
    }

    /// Adds or replaces a dataset in [`CATALOGUE`].
    pub fn put(&self, id: &str, turtle: &str) {
        self.mock.put(CATALOGUE, id, turtle);
    }
}

impl Deref for FakePiveau {
    type Target = Mock;

    fn deref(&self) -> &Mock {
        &self.mock
    }
}

/// A fresh dataset id in Piveau's style (not a UUID).
pub fn new_id() -> String {
    format!("dataset-{}", Uuid::new_v4().simple())
}
