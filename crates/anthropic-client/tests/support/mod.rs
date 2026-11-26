//! The Anthropic mock and a fake Azure managed identity endpoint, each on a free local port, so a
//! test drives the real HTTP clients end to end: identity token, exchange, message.

// Each test binary uses a different part of these helpers.
#![allow(dead_code)]
// A failed unwrap is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
    time::Duration,
};

use anthropic_client::{
    AnthropicClient, AnthropicConfig, AnthropicError, CredentialsConfig, FederationConfig,
    IdentityConfig, Message, Role, Secret,
};
use anthropic_mock::Mock;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::{Value, json};
use url::Url;

pub const RULE_ID: &str = "fdrl_test";
pub const ORGANIZATION_ID: &str = "11111111-2222-3333-4444-555555555555";
pub const WORKSPACE_ID: &str = "wrkspc_test";
pub const AUDIENCE: &str = "api://po-box-test";
pub const IDENTITY_HEADER: &str = "platform-identity-secret";
pub const API_KEY: &str = "sk-ant-api-test-key";

/// What the identity endpoint was asked.
#[derive(Debug, Clone)]
pub struct IdentityRequest {
    pub identity_header: String,
    pub query: HashMap<String, String>,
}

#[derive(Debug, Default)]
struct IdentityInner {
    requests: Vec<IdentityRequest>,
    failures: VecDeque<u16>,
    delay: Duration,
}

/// A stand-in for Azure Container Apps' `IDENTITY_ENDPOINT`.
#[derive(Debug, Clone, Default)]
pub struct Identity(Arc<Mutex<IdentityInner>>);

impl Identity {
    pub fn requests(&self) -> Vec<IdentityRequest> {
        self.0.lock().unwrap().requests.clone()
    }

    /// Answers the next request with this status and no token.
    pub fn fail_next(&self, status: u16) {
        self.0.lock().unwrap().failures.push_back(status);
    }

    /// Makes every answer take this long, so concurrent callers overlap.
    pub fn set_delay(&self, delay: Duration) {
        self.0.lock().unwrap().delay = delay;
    }
}

async fn identity_token(
    State(identity): State<Identity>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let (failure, delay, number) = {
        let mut inner = identity.0.lock().unwrap();
        inner.requests.push(IdentityRequest {
            identity_header: headers
                .get("x-identity-header")
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default()
                .to_owned(),
            query,
        });
        (
            inner.failures.pop_front(),
            inner.delay,
            inner.requests.len(),
        )
    };
    tokio::time::sleep(delay).await;
    if let Some(status) = failure {
        return StatusCode::from_u16(status).unwrap().into_response();
    }
    Json(json!({"access_token": format!("entra-jwt-{number}"), "token_type": "Bearer"}))
        .into_response()
}

async fn bind() -> (tokio::net::TcpListener, Url) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    (listener, url)
}

fn spawn(listener: tokio::net::TcpListener, router: Router) {
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
}

pub struct Harness {
    pub client: AnthropicClient,
    pub mock: Mock,
    pub identity: Identity,
    pub identity_url: Url,
}

pub fn config(base_url: Url, credentials: CredentialsConfig) -> AnthropicConfig {
    AnthropicConfig {
        base_url,
        credentials,
        model: "claude-sonnet-5-5".to_owned(),
        effort: "medium".to_owned(),
        max_tokens: 1000,
    }
}

async fn start_with(
    credentials: impl FnOnce(Url) -> CredentialsConfig,
    unreachable_identity: bool,
) -> Harness {
    let (router, mock) = anthropic_mock::app();
    let (listener, anthropic_url) = bind().await;
    spawn(listener, router);

    let identity = Identity::default();
    let (listener, mut identity_url) = bind().await;
    spawn(
        listener,
        Router::new()
            .route("/msi/token", get(identity_token))
            .with_state(identity.clone()),
    );
    identity_url.set_path("/msi/token");
    let endpoint = if unreachable_identity {
        // Nothing listens on the discard port.
        Url::parse("http://127.0.0.1:9/msi/token").unwrap()
    } else {
        identity_url.clone()
    };

    let client = AnthropicClient::new(&config(anthropic_url, credentials(endpoint))).unwrap();
    Harness {
        client,
        mock,
        identity,
        identity_url,
    }
}

pub fn federation(endpoint: Url) -> CredentialsConfig {
    CredentialsConfig::Federation(Box::new(FederationConfig {
        rule_id: RULE_ID.to_owned(),
        organization_id: ORGANIZATION_ID.to_owned(),
        workspace_id: WORKSPACE_ID.to_owned(),
        identity: IdentityConfig {
            endpoint,
            header: Secret::new(IDENTITY_HEADER.to_owned()),
            audience: AUDIENCE.to_owned(),
            client_id: Some("identity-client-1".to_owned()),
        },
    }))
}

/// A client that authenticates by federation, against a mock that insists on the right rule.
pub async fn start_federated() -> Harness {
    let harness = start_with(federation, false).await;
    harness
        .mock
        .expect_federation(RULE_ID, ORGANIZATION_ID, WORKSPACE_ID);
    harness
}

/// A federated client whose identity endpoint cannot be reached.
pub async fn start_federated_without_identity() -> Harness {
    start_with(federation, true).await
}

pub async fn start_with_api_key() -> Harness {
    let harness = start_with(
        |_| CredentialsConfig::ApiKey(Secret::new(API_KEY.to_owned())),
        false,
    )
    .await;
    harness.mock.expect_api_key(API_KEY);
    harness
}

/// One chat-shaped call; the mock answers it with the first epic listed in the prompt.
pub async fn ask(client: &AnthropicClient) -> Result<String, AnthropicError> {
    let schema = json!({"type": "object", "properties": {"epic_key": {"type": "string"}}});
    client
        .complete(
            "system prompt",
            &[Message {
                role: Role::User,
                content: "Pick one:\n- IMPL-1: Metadata automation".to_owned(),
            }],
            &schema,
        )
        .await
}

/// The credential headers a recorded message request carried.
pub fn credential_headers(
    request: &anthropic_mock::Recorded,
) -> (Option<&String>, Option<&String>) {
    (
        request.headers.get("authorization"),
        request.headers.get("x-api-key"),
    )
}

pub fn answer_key(answer: &str) -> String {
    serde_json::from_str::<Value>(answer).unwrap()["epic_key"]
        .as_str()
        .unwrap()
        .to_owned()
}
