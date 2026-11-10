//! `tools/ckan-mock`, started for one test. Derefs to its control handle.

use std::ops::Deref;

use ckan_mock::Mock;
use url::Url;

pub struct FakeCkan {
    base_url: Url,
    mock: Mock,
}

impl FakeCkan {
    pub async fn start() -> Self {
        let (base_url, mock) = ckan_mock::spawn().await.unwrap();
        Self { base_url, mock }
    }

    pub fn base_url(&self) -> Url {
        self.base_url.clone()
    }
}

impl Deref for FakeCkan {
    type Target = Mock;

    fn deref(&self) -> &Mock {
        &self.mock
    }
}
