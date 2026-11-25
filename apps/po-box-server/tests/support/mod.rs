//! The two mocks in `tools/` (the ones `pnpm nx serve` runs) and this server's router, each on a
//! free local port, so a test drives the real HTTP stack end to end, including the sign-in to
//! Atlassian.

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
    config::{AnthropicConfig, AtlassianConfig, Config, Secret},
    products::ProductCatalog,
    protected_router, public_router,
};
use reqwest::redirect::Policy;
use serde_json::{Value, json};
use url::Url;

pub const PRODUCTS: &str = r#"{"products": [
    {"id": "alpha", "name": "Alpha", "description": "The alpha product.",
     "jira": {"project_key": "IMPL", "board_id": 41,
              "issue_types": {"spike": "Spike", "task": "Task", "story": "Story", "bug": "Bug"}} },
    {"id": "beta", "name": "Beta", "description": "The beta product.",
     "jira": {"project_key": "FDP", "board_id": 176,
              "issue_types": {"task": "Task", "story": "Story", "bug": "Bug"}}}
]}"#;

pub const API_KEY: &str = "sk-test-key-123";
pub const CLIENT_ID: &str = "po-box-test-client";
pub const CLIENT_SECRET: &str = "super-secret-client-secret";
pub const CLIENT_URL: &str = "https://po-box.example";
pub const OWNER_ACCOUNT: &str = "acc-owner";
pub const OWNER_NAME: &str = "Olivia Owner";
pub const OTHER_ACCOUNT: &str = "acc-other";
pub const OTHER_NAME: &str = "Otto Other";

async fn bind() -> (tokio::net::TcpListener, Url) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    (listener, url)
}

fn spawn(listener: tokio::net::TcpListener, router: Router) {
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
}

pub struct Harness {
    pub client: reqwest::Client,
    /// A client that does not follow redirects, to walk the sign-in one step at a time.
    pub plain: reqwest::Client,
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

    pub async fn delete(&self, path: &str) -> u16 {
        self.client
            .delete(self.base.join(path).unwrap())
            .send()
            .await
            .unwrap()
            .status()
            .as_u16()
    }

    /// The first step of signing in: the address to send the browser to.
    pub async fn authorize_url(&self, return_to: &str) -> String {
        let (status, body) = self
            .post(
                "/jira/connection/authorize",
                &json!({"return_to": return_to}),
            )
            .await;
        assert_eq!(status, 200, "{body}");
        body["url"].as_str().unwrap().to_owned()
    }

    /// Follows one redirect and returns where it pointed.
    pub async fn redirect_of(&self, url: &str) -> String {
        let response = self.plain.get(url).send().await.unwrap();
        assert!(response.status().is_redirection(), "{}", response.status());
        response.headers()["location"].to_str().unwrap().to_owned()
    }

    /// Signs the person in to Atlassian the way a browser would (the mock approves the consent
    /// screen) and returns where the callback sent the browser back to.
    pub async fn connect(&self, return_to: &str) -> String {
        let authorize = self.authorize_url(return_to).await;
        let callback = self.redirect_of(&authorize).await;
        self.redirect_of(&callback).await
    }
}

/// Starts the mocks and the server, signed in to PO Box as `principal` but **not** to Atlassian.
pub async fn start(principal: Principal) -> Harness {
    start_with_site(principal, None).await
}

/// As [`start`], but the server believes the Jira site is at `site` instead of at the mock.
pub async fn start_with_site(principal: Principal, site: Option<&str>) -> Harness {
    let (anthropic_router, anthropic) = anthropic_mock::app();
    anthropic.expect_api_key(API_KEY);
    let (jira_router, jira) = jira_mock::app();
    jira.expect_client(CLIENT_ID, CLIENT_SECRET);
    for (account_id, display_name, email) in [
        (OWNER_ACCOUNT, OWNER_NAME, "owner@example.org"),
        (OTHER_ACCOUNT, OTHER_NAME, "other@example.org"),
    ] {
        jira.add_user(User {
            account_id: account_id.to_owned(),
            display_name: display_name.to_owned(),
            email: email.to_owned(),
        });
    }
    jira.set_consent_user(OWNER_ACCOUNT);
    jira.add_project("IMPL", &["Task", "Story", "Bug", "Epic", "Spike"]);
    jira.add_project("FDP", &["Task", "Story", "Bug", "Epic"]);
    jira.add_epic("IMPL-1", "IMPL", "Metadata automation", false);
    jira.add_epic("IMPL-2", "IMPL", "XNAT to FAIR Data Point", false);
    jira.add_epic("IMPL-3", "IMPL", "Retired epic", true);
    jira.add_epic("FDP-1", "FDP", "FAIR Data Point client", false);

    let (jira_listener, jira_url) = bind().await;
    spawn(jira_listener, jira_router);
    let (anthropic_listener, anthropic_url) = bind().await;
    spawn(anthropic_listener, anthropic_router);
    // The callback address has to be known before the state is built, so the server's port is
    // bound first.
    let (listener, base) = bind().await;

    let config = Config {
        anthropic: AnthropicConfig {
            base_url: anthropic_url,
            api_key: Secret::new(API_KEY.to_owned()),
            model: "claude-sonnet-5-5".to_owned(),
            effort: "medium".to_owned(),
            max_tokens: 8000,
        },
        atlassian: AtlassianConfig {
            site_url: site.map_or_else(|| jira_url.clone(), |site| Url::parse(site).unwrap()),
            auth_base_url: jira_url.clone(),
            api_base_url: jira_url,
            client_id: CLIENT_ID.to_owned(),
            client_secret: Secret::new(CLIENT_SECRET.to_owned()),
            redirect_uri: base.join("/oauth/atlassian/callback").unwrap(),
            scopes: "read:jira-work write:jira-work read:jira-user offline_access".to_owned(),
            client_url: Url::parse(CLIENT_URL).unwrap(),
        },
    };
    let state = AppState::new(ProductCatalog::from_json(PRODUCTS).unwrap(), &config).unwrap();
    let (protected, _) = protected_router().split_for_parts();
    let (public, _) = public_router().split_for_parts();
    // The real server puts the Keycloak middleware here; the tests put the identity it would.
    let app = protected
        .layer(Extension(principal))
        .merge(public)
        .with_state(state);
    spawn(listener, app);

    Harness {
        client: reqwest::Client::new(),
        plain: reqwest::Client::builder()
            .redirect(Policy::none())
            .build()
            .unwrap(),
        base,
        anthropic,
        jira,
    }
}

/// [`start`], then signed in to Atlassian as the Product Owner's own Jira user.
pub async fn start_connected() -> Harness {
    let harness = start(product_owner()).await;
    let back = harness.connect("/products/alpha").await;
    assert!(back.ends_with("jira=connected"), "{back}");
    harness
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
    principal(&[ROLE_PRODUCT_OWNER], Some("owner@example.org"))
}
