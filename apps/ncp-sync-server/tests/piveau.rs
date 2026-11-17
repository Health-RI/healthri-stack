//! `Piveau` against the mock: paging through catalogues, and fetching one dataset.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::time::Duration;

use axum::Router;
use axum::routing::get;
use ncp_sync_server::piveau::{Error, Piveau};
use support::fake_piveau::{CATALOGUE, FakePiveau};

fn client(fake: &FakePiveau, catalogues: &[&str]) -> Piveau {
    Piveau::new(
        fake.base_url(),
        catalogues.iter().map(|&id| id.to_owned()).collect(),
        Duration::from_secs(5),
    )
    .unwrap()
}

#[tokio::test]
async fn the_listing_reads_every_page_of_every_catalogue() {
    let fake = FakePiveau::start().await;
    // More than two pages of 5000 in one catalogue, and a second catalogue.
    let mut expected: Vec<String> = (0..12_001).map(|i| format!("d-{i:05}")).collect();
    for id in &expected {
        fake.put(id, "");
    }
    fake.mock_put_other("other", "e-1");
    expected.sort();
    expected.push("e-1".to_owned());

    let ids = client(&fake, &[CATALOGUE, "other"])
        .dataset_ids()
        .await
        .unwrap();
    assert_eq!(ids, expected);
}

#[tokio::test]
async fn a_dataset_in_two_catalogues_is_listed_once() {
    let fake = FakePiveau::start().await;
    fake.put("shared", "");
    fake.mock_put_other("other", "shared");

    let ids = client(&fake, &[CATALOGUE, "other"])
        .dataset_ids()
        .await
        .unwrap();
    assert_eq!(ids, vec!["shared".to_owned()]);
}

#[tokio::test]
async fn an_empty_catalogue_is_an_empty_listing() {
    let fake = FakePiveau::start().await;
    assert!(
        client(&fake, &[CATALOGUE])
            .dataset_ids()
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn an_unknown_catalogue_is_an_error_not_an_empty_listing() {
    let fake = FakePiveau::start().await;
    fake.put("d", "");

    let result = client(&fake, &[CATALOGUE, "missing"]).dataset_ids().await;
    assert!(matches!(result, Err(Error::UnknownCatalogue(id)) if id == "missing"));
}

#[tokio::test]
async fn a_failing_listing_is_an_error() {
    let fake = FakePiveau::start().await;
    fake.set_listing_fails(true);
    assert!(matches!(
        client(&fake, &[CATALOGUE]).dataset_ids().await,
        Err(Error::Status(_))
    ));
}

#[tokio::test]
async fn a_dataset_comes_as_turtle() {
    let fake = FakePiveau::start().await;
    fake.put(
        "d",
        "<https://example.org/d> a <http://www.w3.org/ns/dcat#Dataset> .",
    );

    let turtle = client(&fake, &[CATALOGUE])
        .dataset_turtle("d")
        .await
        .unwrap()
        .unwrap();
    assert!(turtle.contains("dcat#Dataset"));
}

#[tokio::test]
async fn an_unknown_dataset_is_none_and_a_broken_one_an_error() {
    let fake = FakePiveau::start().await;
    let piveau = client(&fake, &[CATALOGUE]);
    assert_eq!(piveau.dataset_turtle("missing").await.unwrap(), None);

    fake.put("broken", "");
    fake.break_dataset("broken");
    assert!(matches!(
        piveau.dataset_turtle("broken").await,
        Err(Error::Status(_))
    ));
}

#[tokio::test]
async fn an_answer_that_is_not_turtle_is_an_error() {
    // A server that ignores Accept and answers JSON-LD.
    let router = Router::new().route(
        "/datasets/{id}",
        get(|| async { ([("content-type", "application/ld+json")], "{}") }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = url::Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await });
    let piveau = Piveau::new(base, vec![CATALOGUE.to_owned()], Duration::from_secs(5)).unwrap();

    assert!(matches!(
        piveau.dataset_turtle("d").await,
        Err(Error::NotTurtle(content_type)) if content_type == "application/ld+json"
    ));
}

#[test]
fn a_client_needs_at_least_one_catalogue() {
    let base = url::Url::parse("http://localhost").unwrap();
    assert!(Piveau::new(base.clone(), vec![], Duration::from_secs(5)).is_err());
    assert!(Piveau::new(base, vec![String::new()], Duration::from_secs(5)).is_err());
}
