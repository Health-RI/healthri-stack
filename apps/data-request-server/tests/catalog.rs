//! `MetadataPointSparqlCatalog` against stand-ins for Metadata Point SPARQL endpoints.

// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::time::Duration;

use data_request_server::catalog::{CatalogError, DatasetCatalog, MetadataPointSparqlCatalog};
use data_request_server::dataset::DatasetIri;
use support::{StubMetadataPoint, unreachable_endpoint};
use url::Url;

const KNOWN: &str = "https://data.example/datasets/known";
const UNTITLED: &str = "https://data.example/datasets/untitled";
const LIMIT: usize = 16 * 1024;

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap()
}

fn catalog(endpoints: Vec<Url>) -> MetadataPointSparqlCatalog {
    MetadataPointSparqlCatalog::new(http(), endpoints, LIMIT)
}

fn iri(text: &str) -> DatasetIri {
    DatasetIri::parse(text).unwrap()
}

#[tokio::test]
async fn finds_a_dataset_and_its_title() {
    let metadata_point = StubMetadataPoint::start(&[(KNOWN, Some("Cohort data"))]).await;
    let found = catalog(vec![metadata_point.endpoint()])
        .resolve(&iri(KNOWN))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.identifier, KNOWN);
    assert_eq!(found.title.as_deref(), Some("Cohort data"));
}

#[tokio::test]
async fn a_dataset_without_a_title_is_still_found() {
    let metadata_point = StubMetadataPoint::start(&[(UNTITLED, None)]).await;
    let found = catalog(vec![metadata_point.endpoint()])
        .resolve(&iri(UNTITLED))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.title, None);
}

#[tokio::test]
async fn a_dataset_no_endpoint_knows_is_not_found_rather_than_an_error() {
    let metadata_point = StubMetadataPoint::start(&[(KNOWN, Some("x"))]).await;
    let found = catalog(vec![metadata_point.endpoint()])
        .resolve(&iri("https://data.example/datasets/other"))
        .await
        .unwrap();
    assert_eq!(found, None);
}

#[tokio::test]
async fn asks_every_endpoint_and_the_one_listed_first_wins() {
    let first = StubMetadataPoint::start(&[(KNOWN, Some("From the first"))]).await;
    let second = StubMetadataPoint::start(&[(KNOWN, Some("From the second"))]).await;
    let other = StubMetadataPoint::start(&[]).await;

    let found = catalog(vec![other.endpoint(), first.endpoint(), second.endpoint()])
        .resolve(&iri(KNOWN))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.title.as_deref(), Some("From the first"));
}

#[tokio::test]
async fn one_endpoint_being_down_does_not_hide_a_dataset_another_has() {
    let up = StubMetadataPoint::start(&[(KNOWN, Some("Cohort data"))]).await;
    let found = catalog(vec![unreachable_endpoint(), up.endpoint()])
        .resolve(&iri(KNOWN))
        .await
        .unwrap();
    assert!(found.is_some());
}

#[tokio::test]
async fn when_nobody_answers_it_says_so_instead_of_claiming_the_dataset_does_not_exist() {
    let result = catalog(vec![unreachable_endpoint()])
        .resolve(&iri(KNOWN))
        .await;
    assert!(matches!(result, Err(CatalogError::Unavailable)));
}

#[tokio::test]
async fn a_down_endpoint_plus_one_that_does_not_know_it_is_not_found() {
    let up = StubMetadataPoint::start(&[]).await;
    let result = catalog(vec![unreachable_endpoint(), up.endpoint()])
        .resolve(&iri(KNOWN))
        .await;
    assert!(matches!(result, Ok(None)));
}

#[tokio::test]
async fn never_follows_a_redirect() {
    let metadata_point = StubMetadataPoint::start(&[(KNOWN, Some("Cohort data"))]).await;
    // `/redirect` would lead to a working endpoint; following it must not happen.
    let result = catalog(vec![metadata_point.url("/redirect")])
        .resolve(&iri(KNOWN))
        .await;
    assert!(matches!(result, Err(CatalogError::Unavailable)));
}

#[tokio::test]
async fn an_answer_larger_than_the_limit_counts_as_no_answer() {
    let metadata_point = StubMetadataPoint::start(&[]).await;
    let result = catalog(vec![metadata_point.url("/huge")])
        .resolve(&iri(KNOWN))
        .await;
    assert!(matches!(result, Err(CatalogError::Unavailable)));
}
