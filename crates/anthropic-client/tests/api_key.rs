//! The API-key way of authenticating: the key goes in `x-api-key` and nowhere else.

// A failed expect is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use anthropic_client::AnthropicError;
use anthropic_mock::Reply;
use support::{API_KEY, answer_key, ask, credential_headers, start_with_api_key};

#[tokio::test]
async fn the_key_travels_in_the_api_key_header_alone() {
    let h = start_with_api_key().await;

    let answer = ask(&h.client).await.expect("answered");

    assert_eq!(answer_key(&answer), "IMPL-1");
    let requests = h.mock.requests();
    assert_eq!(requests.len(), 1);
    let (authorization, api_key) = credential_headers(&requests[0]);
    assert_eq!(api_key.map(String::as_str), Some(API_KEY));
    assert_eq!(authorization, None);
    assert!(!requests[0].body.to_string().contains(API_KEY));
    assert!(h.mock.exchanges().is_empty());
}

#[tokio::test]
async fn a_refused_key_is_an_error_and_is_not_retried() {
    let h = start_with_api_key().await;
    // The mock refuses any key but the one it expects.
    h.mock.expect_api_key("some-other-key");

    let error = ask(&h.client).await.expect_err("refused");

    assert!(matches!(error, AnthropicError::Status(401)));
    assert_eq!(
        h.mock.requests().len(),
        1,
        "a key does not get better by asking again"
    );
}

#[tokio::test]
async fn an_overloaded_api_is_a_status_error() {
    let h = start_with_api_key().await;
    h.mock.queue(Reply::Status(529));

    assert!(matches!(
        ask(&h.client).await,
        Err(AnthropicError::Status(529))
    ));
}

#[tokio::test]
async fn a_refusal_and_a_cut_off_answer_are_told_apart() {
    let h = start_with_api_key().await;
    h.mock.queue(Reply::Refusal);
    h.mock.queue(Reply::Truncated("{\"epic".to_owned()));

    assert!(matches!(ask(&h.client).await, Err(AnthropicError::Refused)));
    assert!(matches!(ask(&h.client).await, Err(AnthropicError::TooLong)));
}
