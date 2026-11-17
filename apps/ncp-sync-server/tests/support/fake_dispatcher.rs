//! `tools/ncp-dispatcher-mock`, started for one test. Derefs to its control handle.

use std::ops::Deref;

use ncp_dispatcher_mock::Mock;
pub use ncp_dispatcher_mock::{Op, Outcome};
use url::Url;

pub const API_KEY: &str = "test-api-key";

pub struct FakeDispatcher {
    base_url: Url,
    mock: Mock,
}

impl FakeDispatcher {
    pub async fn start() -> Self {
        let (base_url, mock) = ncp_dispatcher_mock::spawn(API_KEY).await.unwrap();
        Self { base_url, mock }
    }

    pub fn base_url(&self) -> Url {
        self.base_url.clone()
    }
}

impl Deref for FakeDispatcher {
    type Target = Mock;

    fn deref(&self) -> &Mock {
        &self.mock
    }
}
