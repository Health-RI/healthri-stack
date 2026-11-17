//! `Dispatcher` against the fake: the submit calls, and following a submission to its outcome.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::time::Duration;

use axum::http::StatusCode;
use ncp_sync_server::dispatcher::{Dispatcher, Error, Submitted, Verification};
use support::fake_dispatcher::{API_KEY, FakeDispatcher, Op, Outcome};

const TURTLE: &str = "<https://example.org/d1> a <http://www.w3.org/ns/dcat#Dataset> .";

fn client(fake: &FakeDispatcher, api_key: &str) -> Dispatcher {
    Dispatcher::new(fake.base_url(), api_key, Duration::from_secs(5)).unwrap()
}

/// Polls until the submission is final, or panics after enough tries for the fake's flow.
async fn settle(dispatcher: &Dispatcher, submitted: &Submitted) -> Verification {
    for _ in 0..5 {
        let verification = dispatcher.poll(&submitted.database_id).await.unwrap();
        if verification != Verification::Pending {
            return verification;
        }
    }
    panic!("never settled");
}

#[tokio::test]
async fn a_create_goes_through_pending_and_ends_with_the_object_id() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, API_KEY);

    let submitted = dispatcher.create(TURTLE.to_owned()).await.unwrap();
    // Not yet handed on; handed on but no report; only DELIVERED.
    for _ in 0..3 {
        assert_eq!(
            dispatcher.poll(&submitted.database_id).await.unwrap(),
            Verification::Pending
        );
    }
    let Verification::Succeeded {
        object_id: Some(object_id),
        correlation_id,
    } = dispatcher.poll(&submitted.database_id).await.unwrap()
    else {
        panic!("expected a success with an object id");
    };

    assert_eq!(correlation_id, format!("{}-msg", submitted.database_id));
    assert_eq!(
        fake.datasets().get(&object_id).map(String::as_str),
        Some(TURTLE)
    );
}

#[tokio::test]
async fn an_update_and_a_delete_address_the_object_id() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, API_KEY);
    fake.insert_dataset("object-x", "old");

    let submitted = dispatcher
        .update("object-x", TURTLE.to_owned())
        .await
        .unwrap();
    assert!(matches!(
        settle(&dispatcher, &submitted).await,
        Verification::Succeeded { .. }
    ));
    assert_eq!(fake.datasets()["object-x"], TURTLE);

    let submitted = dispatcher.delete("object-x").await.unwrap().unwrap();
    assert!(matches!(
        settle(&dispatcher, &submitted).await,
        Verification::Succeeded { .. }
    ));
    assert!(fake.datasets().is_empty());
    assert_eq!(
        fake.submissions(),
        vec![
            (Op::Update, Some("object-x".to_owned())),
            (Op::Delete, Some("object-x".to_owned())),
        ]
    );
}

#[tokio::test]
async fn a_delete_answered_without_a_body_has_nothing_to_follow() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, API_KEY);
    fake.insert_dataset("object-x", "old");
    fake.set_delete_has_body(false);

    assert_eq!(dispatcher.delete("object-x").await.unwrap(), None);
}

#[tokio::test]
async fn a_failed_report_carries_its_error_code_but_not_its_details() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, API_KEY);
    fake.set_outcome(Outcome::Fail("ERR_HD_0101".to_owned()));

    let submitted = dispatcher.create(TURTLE.to_owned()).await.unwrap();
    let Verification::Failed {
        error_code,
        error_description,
        ..
    } = settle(&dispatcher, &submitted).await
    else {
        panic!("expected a failure");
    };
    assert_eq!(error_code.as_deref(), Some("ERR_HD_0101"));
    assert_eq!(error_description.as_deref(), Some("rejected by the mock"));
    assert!(fake.datasets().is_empty());
}

#[tokio::test]
async fn a_message_that_only_gets_delivered_stays_pending() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, API_KEY);
    fake.set_outcome(Outcome::Never);

    let submitted = dispatcher.create(TURTLE.to_owned()).await.unwrap();
    for _ in 0..5 {
        assert_eq!(
            dispatcher.poll(&submitted.database_id).await.unwrap(),
            Verification::Pending
        );
    }
}

#[tokio::test]
async fn an_unknown_database_id_is_pending_not_an_error() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, API_KEY);

    assert_eq!(
        dispatcher.poll("db-unknown").await.unwrap(),
        Verification::Pending
    );
}

#[tokio::test]
async fn a_client_error_is_a_rejection_and_a_server_error_is_not() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, API_KEY);

    fake.reject_next(StatusCode::BAD_REQUEST);
    let error = dispatcher.create(TURTLE.to_owned()).await.unwrap_err();
    assert!(error.is_rejection());

    fake.reject_next(StatusCode::INTERNAL_SERVER_ERROR);
    let error = dispatcher.create(TURTLE.to_owned()).await.unwrap_err();
    assert!(!error.is_rejection());
    assert!(matches!(
        error,
        Error::Status(StatusCode::INTERNAL_SERVER_ERROR)
    ));
}

#[tokio::test]
async fn a_wrong_api_key_is_refused() {
    let fake = FakeDispatcher::start().await;
    let dispatcher = client(&fake, "wrong-key");

    let error = dispatcher.create(TURTLE.to_owned()).await.unwrap_err();
    assert!(matches!(error, Error::Status(StatusCode::UNAUTHORIZED)));
    assert!(matches!(
        dispatcher.poll("db-1").await,
        Err(Error::Status(StatusCode::UNAUTHORIZED))
    ));
}

#[tokio::test]
async fn an_unreachable_dispatcher_is_not_a_rejection() {
    // Bind and drop a listener to get a port nothing listens on.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    drop(listener);
    let base = url::Url::parse(&format!("http://{addr}")).unwrap();
    let dispatcher = Dispatcher::new(base, API_KEY, Duration::from_secs(5)).unwrap();

    let error = dispatcher.create(TURTLE.to_owned()).await.unwrap_err();
    assert!(matches!(error, Error::Transport(_)));
    assert!(!error.is_rejection());
    assert!(error.was_not_sent());
}
