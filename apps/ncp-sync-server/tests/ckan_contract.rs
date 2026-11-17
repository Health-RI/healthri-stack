//! `Ckan` and the content hash against a real CKAN, when `CKAN_CONTRACT_BASE_URL` points at one
//! (for example `https://ckan-test.healthdata.nl`). Skipped otherwise, so CI never depends on
//! an external service. Read-only, and it fetches every dataset once or twice, so expect it to
//! take a while.
//!
//! The protocol is asserted; the data is reported. A dataset CKAN can't render, or renders as
//! Turtle that doesn't parse, is a problem in the catalogue's content or its DCAT profile, not
//! in this client, so it is printed rather than failing the test.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::time::Duration;

use ncp_sync_server::ckan::Ckan;
use ncp_sync_server::hash::canonical_hash;

const BASE_URL_VAR: &str = "CKAN_CONTRACT_BASE_URL";

#[tokio::test]
async fn a_real_ckan_lists_datasets_and_renders_them_as_stable_turtle() {
    let Ok(base_url) = std::env::var(BASE_URL_VAR) else {
        eprintln!("{BASE_URL_VAR} not set; skipping");
        return;
    };
    let ckan = Ckan::new(base_url.parse().unwrap(), Duration::from_secs(30)).unwrap();

    let ids = ckan.dataset_ids().await.unwrap();
    assert!(!ids.is_empty(), "the CKAN lists no datasets");

    let mut unrenderable = Vec::new();
    let mut invalid = Vec::new();
    let mut checked_stability = false;
    for id in &ids {
        let turtle = match ckan.dataset_turtle(*id).await {
            Ok(Some(turtle)) => turtle,
            Ok(None) => panic!("listed dataset {id} is not found"),
            Err(error) => {
                unrenderable.push((*id, error.to_string()));
                continue;
            }
        };
        let Ok(hash) = canonical_hash(&turtle) else {
            invalid.push(*id);
            continue;
        };
        if !checked_stability {
            let again = ckan.dataset_turtle(*id).await.unwrap().unwrap();
            assert_eq!(
                hash,
                canonical_hash(&again).unwrap(),
                "an unchanged dataset must hash the same on every fetch"
            );
            checked_stability = true;
        }
    }

    eprintln!(
        "{} datasets: {} not renderable, {} invalid Turtle",
        ids.len(),
        unrenderable.len(),
        invalid.len()
    );
    for (id, error) in &unrenderable {
        eprintln!("  not renderable: {id}: {error}");
    }
    for id in &invalid {
        eprintln!("  invalid Turtle: {id}");
    }
    assert!(checked_stability, "no dataset renders as valid Turtle");
}
