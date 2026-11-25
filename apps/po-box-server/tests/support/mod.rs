//! The two mocks in `tools/` (the ones `pnpm nx serve` runs) and this server's router, each on a
//! free local port, so a test drives the real HTTP stack end to end.

// Each test binary uses a different part of these helpers.
#![allow(dead_code)]
// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::HashSet;

use anthropic_mock::Mock as AnthropicMock;
use auth_core::Principal;
use axum::{Extension, Router};
use jira_mock::{Mock as JiraMock, User};
use po_box_server::{
    AppState,
    access::ROLE_PRODUCT_OWNER,
    config::{AnthropicConfig, Config, JiraConfig, Secret},
    products::ProductCatalog,
    protected_router,
};
use serde_json::Value;
use url::Url;

pub const PRODUCTS: &str = r#"{"products": [
    {"id": "alpha", "name": "Alpha", "description": "The alpha product.",
     "jira": {"project_key": "IMPL", "board_id": 41,
              "issue_types": {"spike": "Spike", "task": "Task", "story": "Story", "bug": "Bug"}}},
    {"id": "beta", "name": "Beta", "description": "The beta product.",
     "jira": {"project_key": "FDP", "board_id": 176,
              "issue_types": {"task": "Task", "story": "Story", "bug": "Bug"}}}
]}"#;

pub const API_KEY: &str = "sk-test-key-123";
pub const JIRA_USER: &str = "service@example.org";
pub const JIRA_TOKEN: &str = "jira-token-456";
pub const OWNER_EMAIL: &str = "owner@example.org";

async fn serve(router: Router) -> Url {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    url
}

pub struct Harness {
    pub client: reqwest::Client,
    pub base: Url,
    pub anthropic: AnthropicMock,
    pub jira: JiraMock,
}

impl Harness {
    pub async fn post(&self, path: &str, body: &Value) -> (u16, Value) {
        let response = self
            .client
            .post(self.base.join(path).unwrap())
            .json(body)
            .send()
            .await
            .unwrap();
        (
            response.status().as_u16(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    pub async fn get(&self, path: &str) -> (u16, Value) {
        let response = self
            .client
            .get(self.base.join(path).unwrap())
            .send()
            .await
            .unwrap();
        (
            response.status().as_u16(),
            response.json().await.unwrap_or(Value::Null),
        )
    }
}

/// Starts the mocks and the server, signed in as `principal`.
pub async fn start(principal: Principal) -> Harness {
    let (anthropic_router, anthropic) = anthropic_mock::app();
    anthropic.expect_api_key(API_KEY);
    let (jira_router, jira) = jira_mock::app();
    jira.expect_authorization(&basic(JIRA_USER, JIRA_TOKEN));
    jira.add_user(User {
        account_id: "acc-owner".to_owned(),
        display_name: "Olivia Owner".to_owned(),
        email: OWNER_EMAIL.to_owned(),
        active: true,
        email_hidden: false,
        avatar_url: None,
    });
    jira.add_project("IMPL", &["Task", "Story", "Bug", "Epic", "Spike"]);
    jira.add_project("FDP", &["Task", "Story", "Bug", "Epic"]);
    jira.add_epic("IMPL-1", "IMPL", "Metadata automation", false);
    jira.add_epic("IMPL-2", "IMPL", "XNAT to FAIR Data Point", false);
    jira.add_epic("IMPL-3", "IMPL", "Retired epic", true);
    jira.add_epic("FDP-1", "FDP", "FAIR Data Point client", false);

    let config = Config {
        anthropic: AnthropicConfig {
            base_url: serve(anthropic_router).await,
            api_key: Secret::new(API_KEY.to_owned()),
            model: "claude-sonnet-5-5".to_owned(),
            effort: "medium".to_owned(),
            max_tokens: 8000,
        },
        jira: JiraConfig {
            base_url: serve(jira_router).await,
            user_email: JIRA_USER.to_owned(),
            api_token: Secret::new(JIRA_TOKEN.to_owned()),
        },
    };
    let state = AppState::new(ProductCatalog::from_json(PRODUCTS).unwrap(), &config).unwrap();
    let (router, _) = protected_router().split_for_parts();
    // The real server puts the Keycloak middleware here; the tests put the identity it would.
    let app = router.layer(Extension(principal)).with_state(state);
    Harness {
        client: reqwest::Client::new(),
        base: serve(app).await,
        anthropic,
        jira,
    }
}

fn basic(user: &str, token: &str) -> String {
    use std::fmt::Write as _;
    // The mock compares the whole header value, so build the same Base64 the client sends.
    let raw = format!("{user}:{token}");
    let table = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes = raw.as_bytes();
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        for i in 0..4 {
            if i <= chunk.len() {
                write!(
                    out,
                    "{}",
                    table[((n >> (18 - 6 * i)) & 63) as usize] as char
                )
                .unwrap();
            } else {
                out.push('=');
            }
        }
    }
    format!("Basic {out}")
}

pub fn principal(roles: &[&str], email: Option<&str>) -> Principal {
    Principal {
        subject: "subject-1".to_owned(),
        email: email.map(str::to_owned),
        display_name: Some("owner".to_owned()),
        roles: roles
            .iter()
            .map(|r| (*r).to_owned())
            .collect::<HashSet<_>>(),
    }
}

pub fn product_owner() -> Principal {
    principal(&[ROLE_PRODUCT_OWNER], Some(OWNER_EMAIL))
}
