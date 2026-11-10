//! `Ckan` against the fake: paging through the listing, and fetching one dataset.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::time::Duration;

use ncp_sync_server::ckan::{Ckan, Error};
use support::fake_ckan::FakeCkan;
use uuid::Uuid;

fn client(fake: &FakeCkan) -> Ckan {
    Ckan::new(fake.base_url(), Duration::from_secs(5)).unwrap()
}

#[tokio::test]
async fn the_listing_reads_every_page() {
    let fake = FakeCkan::start().await;
    // More than two pages of 1000.
    let mut expected: Vec<Uuid> = (0..2500).map(|_| Uuid::new_v4()).collect();
    for id in &expected {
        fake.put(*id, "");
    }
    expected.sort();

    assert_eq!(client(&fake).dataset_ids().await.unwrap(), expected);
}

#[tokio::test]
async fn an_empty_catalogue_is_an_empty_listing() {
    let fake = FakeCkan::start().await;
    assert!(client(&fake).dataset_ids().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_listing_that_does_not_add_up_is_an_error_not_a_shorter_list() {
    let fake = FakeCkan::start().await;
    fake.put(Uuid::new_v4(), "");
    fake.set_count_drift(1);

    assert!(matches!(
        client(&fake).dataset_ids().await,
        Err(Error::Incomplete {
            expected: 2,
            got: 1
        })
    ));
}

#[tokio::test]
async fn a_failing_listing_is_an_error() {
    let fake = FakeCkan::start().await;
    fake.set_listing_fails(true);
    assert!(matches!(
        client(&fake).dataset_ids().await,
        Err(Error::Status(_))
    ));
}

#[tokio::test]
async fn a_dataset_comes_as_health_dcat_ap_turtle() {
    let fake = FakeCkan::start().await;
    let id = Uuid::new_v4();
    fake.put(
        id,
        "<https://example.org/d> a <http://www.w3.org/ns/dcat#Dataset> .",
    );

    let turtle = client(&fake).dataset_turtle(id).await.unwrap().unwrap();
    assert!(turtle.contains("dcat#Dataset"));
}

#[tokio::test]
async fn an_unknown_dataset_is_none_and_a_broken_one_an_error() {
    let fake = FakeCkan::start().await;
    let ckan = client(&fake);
    assert_eq!(ckan.dataset_turtle(Uuid::new_v4()).await.unwrap(), None);

    let broken = Uuid::new_v4();
    fake.put(broken, "");
    fake.break_dataset(broken);
    assert!(matches!(
        ckan.dataset_turtle(broken).await,
        Err(Error::Status(_))
    ));
}
