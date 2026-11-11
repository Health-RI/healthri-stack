//! `Piveau` and the content hash against a real Piveau hub-repo, when `PIVEAU_CONTRACT_BASE_URL`
//! (the hub-repo API, for example `https://hdeu-test.healthdata.nl/hub/api/repo`) and
//! `PIVEAU_CONTRACT_CATALOGUE_IDS` (comma-separated) point at one. Skipped otherwise, so CI never
//! depends on an external service. Read-only.
//!
//! The protocol is asserted; the data is reported. A dataset that can't be served, or is served
//! as Turtle that doesn't parse, is a problem in the catalogue's content, not in this client, so
//! it is printed rather than failing the test.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::time::Duration;

use ncp_sync_server::hash::canonical_hash;
use ncp_sync_server::piveau::Piveau;

const BASE_URL_VAR: &str = "PIVEAU_CONTRACT_BASE_URL";
const CATALOGUES_VAR: &str = "PIVEAU_CONTRACT_CATALOGUE_IDS";

#[tokio::test]
async fn a_real_piveau_lists_datasets_and_serves_them_as_stable_turtle() {
    let (Ok(base_url), Ok(catalogues)) =
        (std::env::var(BASE_URL_VAR), std::env::var(CATALOGUES_VAR))
    else {
        eprintln!("{BASE_URL_VAR} and {CATALOGUES_VAR} not set; skipping");
        return;
    };
    let catalogue_ids = catalogues
        .split(',')
        .map(|id| id.trim().to_owned())
        .collect();
    let piveau = Piveau::new(
        base_url.parse().unwrap(),
        catalogue_ids,
        Duration::from_secs(30),
    )
    .unwrap();

    let ids = piveau.dataset_ids().await.unwrap();
    eprintln!("{} datasets listed", ids.len());

    let mut unservable = Vec::new();
    let mut invalid = Vec::new();
    let mut checked_stability = false;
    for id in &ids {
        let turtle = match piveau.dataset_turtle(id).await {
            Ok(Some(turtle)) => turtle,
            Ok(None) => panic!("listed dataset {id} is not found"),
            Err(error) => {
                unservable.push((id.clone(), error.to_string()));
                continue;
            }
        };
        let Ok(hash) = canonical_hash(&turtle) else {
            invalid.push(id.clone());
            continue;
        };
        if !checked_stability {
            let again = piveau.dataset_turtle(id).await.unwrap().unwrap();
            assert_eq!(
                hash,
                canonical_hash(&again).unwrap(),
                "an unchanged dataset must hash the same on every fetch"
            );
            checked_stability = true;
        }
    }

    eprintln!(
        "{} not servable, {} invalid Turtle",
        unservable.len(),
        invalid.len()
    );
    for (id, error) in &unservable {
        eprintln!("  not servable: {id}: {error}");
    }
    for id in &invalid {
        eprintln!("  invalid Turtle: {id}");
    }
}
