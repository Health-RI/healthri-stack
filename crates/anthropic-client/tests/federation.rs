//! Workload identity federation: identity token from the platform, exchange for an access token,
//! the access token on the request, and what happens when each step fails.

// A failed expect is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::time::Duration;

use anthropic_client::{AnthropicError, AuthError};
use anthropic_mock::{ExchangeReply, Reply};
use serde_json::json;
use support::{
    AUDIENCE, IDENTITY_HEADER, ORGANIZATION_ID, RULE_ID, WORKSPACE_ID, answer_key, ask,
    credential_headers, start_federated, start_federated_without_identity,
};

#[tokio::test]
async fn a_call_asks_the_platform_exchanges_the_token_and_sends_it_as_a_bearer() {
    let h = start_federated().await;

    let answer = ask(&h.client).await.expect("answered");

    assert_eq!(answer_key(&answer), "IMPL-1");

    // The platform was asked for a token for this audience and identity, proving who is asking.
    let asked = h.identity.requests();
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].identity_header, IDENTITY_HEADER);
    assert_eq!(asked[0].query["resource"], AUDIENCE);
    assert_eq!(asked[0].query["client_id"], "identity-client-1");
    assert_eq!(asked[0].query["api-version"], "2019-08-01");

    // That token was exchanged under the configured rule, in the documented shape.
    let exchanges = h.mock.exchanges();
    assert_eq!(
        exchanges,
        vec![json!({
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": "entra-jwt-1",
            "federation_rule_id": RULE_ID,
            "organization_id": ORGANIZATION_ID,
            "workspace_id": WORKSPACE_ID,
        })]
    );

    // The message carries the issued token as a bearer and no API key.
    let requests = h.mock.requests();
    let (authorization, api_key) = credential_headers(&requests[0]);
    assert_eq!(
        authorization.map(String::as_str),
        Some("Bearer sk-ant-oat01-mock-1")
    );
    assert_eq!(api_key, None);
    // Neither credential is in the body.
    let body = requests[0].body.to_string();
    assert!(!body.contains("sk-ant-oat01") && !body.contains("entra-jwt"));
}

#[tokio::test]
async fn a_token_is_reused_until_it_nears_its_end() {
    let h = start_federated().await;

    for _ in 0..3 {
        ask(&h.client).await.expect("answered");
    }

    assert_eq!(h.mock.exchanges().len(), 1);
    assert_eq!(h.identity.requests().len(), 1);
    assert_eq!(h.mock.requests().len(), 3);
}

#[tokio::test]
async fn a_token_near_its_end_is_exchanged_again_with_a_fresh_identity_token() {
    let h = start_federated().await;
    // Under the two minutes before the end that a token is renewed in.
    h.mock.set_token_lifetime(60);

    ask(&h.client).await.expect("answered");
    ask(&h.client).await.expect("answered");

    let exchanges = h.mock.exchanges();
    assert_eq!(exchanges.len(), 2);
    assert_eq!(exchanges[0]["assertion"], "entra-jwt-1");
    assert_eq!(exchanges[1]["assertion"], "entra-jwt-2");
    let requests = h.mock.requests();
    assert_eq!(
        requests[1].headers["authorization"],
        "Bearer sk-ant-oat01-mock-2"
    );
}

#[tokio::test]
async fn a_failed_renewal_keeps_using_a_token_that_is_still_good() {
    let h = start_federated().await;
    // 60 s is inside the renewal margin but outside the 30 s a token must have left to be trusted.
    h.mock.set_token_lifetime(60);
    ask(&h.client).await.expect("answered");
    h.mock.queue_exchange(ExchangeReply::Status(503));

    let answer = ask(&h.client).await.expect("the old token still works");

    assert_eq!(answer_key(&answer), "IMPL-1");
    let requests = h.mock.requests();
    assert_eq!(
        requests[1].headers["authorization"],
        "Bearer sk-ant-oat01-mock-1"
    );
}

#[tokio::test]
async fn concurrent_calls_share_one_exchange() {
    let h = start_federated().await;
    // The identity answer is slow, so all eight calls arrive while the first is exchanging.
    h.identity.set_delay(Duration::from_millis(200));

    let calls: Vec<_> = (0..8)
        .map(|_| {
            let client = h.client.clone();
            tokio::spawn(async move { ask(&client).await })
        })
        .collect();
    for call in calls {
        call.await.expect("joined").expect("answered");
    }

    assert_eq!(h.identity.requests().len(), 1);
    assert_eq!(h.mock.exchanges().len(), 1);
    assert_eq!(h.mock.requests().len(), 8);
}

#[tokio::test]
async fn a_revoked_token_is_replaced_and_the_call_retried_once() {
    let h = start_federated().await;
    ask(&h.client).await.expect("answered");
    h.mock.revoke_issued_tokens();

    let answer = ask(&h.client).await.expect("retried with a new token");

    assert_eq!(answer_key(&answer), "IMPL-1");
    assert_eq!(h.mock.exchanges().len(), 2);
    let requests = h.mock.requests();
    // The first call, then the attempt with the revoked token, then the retry with the new one.
    assert_eq!(requests.len(), 3);
    assert_eq!(
        requests[1].headers["authorization"],
        "Bearer sk-ant-oat01-mock-1"
    );
    assert_eq!(
        requests[2].headers["authorization"],
        "Bearer sk-ant-oat01-mock-2"
    );
}

#[tokio::test]
async fn a_token_refused_again_after_the_retry_is_an_error() {
    let h = start_federated().await;
    h.mock.queue(Reply::Status(401));
    h.mock.queue(Reply::Status(401));

    let error = ask(&h.client).await.expect_err("refused twice");

    // The mock only checks the credential and then replies with the queued status.
    assert!(matches!(error, AnthropicError::Status(401)));
    assert_eq!(h.mock.requests().len(), 2, "one retry, not a loop");
    assert_eq!(h.mock.exchanges().len(), 2);
}

#[tokio::test]
async fn an_unreachable_identity_endpoint_stops_the_call_before_anything_is_sent() {
    let h = start_federated_without_identity().await;

    let error = ask(&h.client).await.expect_err("no identity");

    assert!(matches!(
        error,
        AnthropicError::Auth(AuthError::IdentityUnreachable(_))
    ));
    assert!(h.mock.exchanges().is_empty());
    assert!(h.mock.requests().is_empty());
}

#[tokio::test]
async fn an_identity_endpoint_that_refuses_stops_the_call() {
    let h = start_federated().await;
    h.identity.fail_next(500);

    let error = ask(&h.client).await.expect_err("no identity token");

    assert!(matches!(
        error,
        AnthropicError::Auth(AuthError::IdentityStatus(500))
    ));
    assert!(h.mock.exchanges().is_empty());
    assert!(h.mock.requests().is_empty());
}

#[tokio::test]
async fn a_refused_exchange_stops_the_call_and_says_nothing_secret() {
    let h = start_federated().await;
    h.mock.queue_exchange(ExchangeReply::Status(401));

    let error = ask(&h.client).await.expect_err("exchange refused");

    assert!(matches!(
        error,
        AnthropicError::Auth(AuthError::ExchangeStatus(401))
    ));
    assert!(h.mock.requests().is_empty());
    let shown = format!("{error} {error:?}");
    assert!(!shown.contains("entra-jwt") && !shown.contains(IDENTITY_HEADER));
}

#[tokio::test]
async fn an_exchange_that_is_not_a_bearer_token_is_rejected() {
    let h = start_federated().await;
    h.mock.queue_exchange(ExchangeReply::Raw(
        json!({"access_token": "x", "token_type": "mac", "expires_in": 3600}),
    ));
    h.mock
        .queue_exchange(ExchangeReply::Raw(json!({"nonsense": true})));

    for _ in 0..2 {
        assert!(matches!(
            ask(&h.client).await,
            Err(AnthropicError::Auth(AuthError::ExchangeMalformed))
        ));
    }
    assert!(h.mock.requests().is_empty());
}

#[tokio::test]
async fn an_exchange_for_the_wrong_rule_is_refused_before_any_message() {
    // The mock expects the configured rule; a client with another rule gets the opaque 401.
    let h = start_federated().await;
    h.mock
        .expect_federation("fdrl_someone_else", ORGANIZATION_ID, WORKSPACE_ID);

    let error = ask(&h.client).await.expect_err("wrong rule");

    assert!(matches!(
        error,
        AnthropicError::Auth(AuthError::ExchangeStatus(401))
    ));
    assert!(h.mock.requests().is_empty());
}

#[tokio::test]
async fn the_client_never_prints_its_credentials() {
    let h = start_federated().await;
    ask(&h.client).await.expect("answered");

    let printed = format!("{:?}", h.client);

    assert!(!printed.contains("sk-ant-oat01") && !printed.contains(IDENTITY_HEADER));
}
