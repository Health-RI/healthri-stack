//! The contract of `dataverse::Client`: the behaviour its callers rely on, checked against
//! `dataverse-mock` (always) and against a real Dataverse environment (only when asked to).
//!
//! # Against a real environment
//!
//! Set all of these and run `cargo test -p dataverse --test contract`:
//!
//! - `DATAVERSE_CONTRACT_BASE_URL`: the Web API root, `https://<org>.crm4.dynamics.com/api/data/v9.2/`
//! - `DATAVERSE_CONTRACT_TOKEN_URL`: the Entra token endpoint of the tenant
//! - `DATAVERSE_CONTRACT_CLIENT_ID`, `DATAVERSE_CONTRACT_CLIENT_SECRET`: an application user
//! - `DATAVERSE_CONTRACT_SCOPE`: `<environment URL>/.default`
//!
//! Only the *read-only* cases run there (`shared_read_only_contract`): this suite never creates,
//! changes or deletes a record in an environment someone else uses. The write cases below are
//! checked against the mock only, so they still have to be confirmed by hand against a development
//! environment before the first real deployment.

// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::{env, net::SocketAddr};

use dataverse::{
    Client, ClientCredentials, ClientCredentialsConfig, Direction, Error, Filter, Query,
    StaticToken, TokenProvider, lookup,
};
use dataverse_mock::{MockConfig, MockState, app};
use reqwest::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use url::Url;
use uuid::Uuid;

const CASES: &str = "incidents";
const CONTACTS: &str = "contacts";
const PLAN_COLUMN: &str = "gacheal_datamanagementplandmpaattachment";
const CLIENT_ID: &str = "test-client";
const CLIENT_SECRET: &str = "test-secret";
const SCOPE: &str = "https://org.example/.default";

#[derive(Debug, Deserialize)]
struct Case {
    incidentid: Uuid,
    title: Option<String>,
    ticketnumber: Option<String>,
    #[serde(rename = "_primarycontactid_value")]
    primary_contact: Option<Uuid>,
    createdon: Option<String>,
}

struct Running {
    addr: SocketAddr,
    state: MockState,
}

impl Running {
    fn api(&self) -> Url {
        Url::parse(&format!("http://{}/api/data/v9.2/", self.addr)).unwrap()
    }

    fn token_url(&self) -> Url {
        Url::parse(&format!("http://{}/tenant/oauth2/v2.0/token", self.addr)).unwrap()
    }

    fn client(&self) -> Client<StaticToken> {
        Client::new(
            reqwest::Client::new(),
            self.api(),
            StaticToken(self.state.issued_token().to_owned()),
        )
    }
}

async fn start_mock() -> Running {
    let (router, state) = app(MockConfig {
        client_id: CLIENT_ID.into(),
        client_secret: CLIENT_SECRET.into(),
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await });
    Running { addr, state }
}

/// What every Dataverse, real or mock, must do for a read.
async fn shared_read_only_contract(client: &Client<impl TokenProvider>) {
    let missing = client
        .get::<Value>(CASES, Uuid::new_v4(), &["title"])
        .await
        .unwrap_err();
    assert!(matches!(missing, Error::NotFound), "got {missing:?}");

    let page: Vec<Value> = client
        .list(CASES, &Query::new().select(&["incidentid"]).top(1))
        .await
        .unwrap();
    assert!(page.len() <= 1);
}

#[tokio::test]
async fn the_mock_satisfies_the_shared_read_only_contract() {
    shared_read_only_contract(&start_mock().await.client()).await;
}

/// Runs only when `DATAVERSE_CONTRACT_*` is set (see the module docs); otherwise it passes
/// without doing anything, so a plain `cargo test` never needs an environment.
#[tokio::test]
async fn a_real_environment_satisfies_the_shared_read_only_contract() {
    let setting = |name: &str| env::var(format!("DATAVERSE_CONTRACT_{name}")).ok();
    let (Some(base), Some(token_url), Some(client_id), Some(client_secret), Some(scope)) = (
        setting("BASE_URL"),
        setting("TOKEN_URL"),
        setting("CLIENT_ID"),
        setting("CLIENT_SECRET"),
        setting("SCOPE"),
    ) else {
        eprintln!("DATAVERSE_CONTRACT_* not set: skipping the real-environment contract");
        return;
    };
    let http = reqwest::Client::new();
    let tokens = ClientCredentials::new(
        http.clone(),
        ClientCredentialsConfig {
            token_url: Url::parse(&token_url).unwrap(),
            client_id,
            client_secret,
            scope,
        },
    );
    shared_read_only_contract(&Client::new(http, Url::parse(&base).unwrap(), tokens)).await;
}

#[tokio::test]
async fn creates_a_case_and_returns_what_dataverse_filled_in() {
    let client = start_mock().await.client();
    let created: Case = client
        .create(CASES, &json!({ "title": "Request A" }))
        .await
        .unwrap();

    assert_eq!(created.title.as_deref(), Some("Request A"));
    assert!(
        created
            .ticketnumber
            .is_some_and(|ticket| ticket.starts_with("CAS-"))
    );
    assert!(created.createdon.is_some());

    let read: Case = client.get(CASES, created.incidentid, &[]).await.unwrap();
    assert_eq!(read.incidentid, created.incidentid);
}

#[tokio::test]
async fn get_returns_only_the_selected_columns_plus_the_key() {
    let client = start_mock().await.client();
    let created: Case = client
        .create(
            CASES,
            &json!({ "title": "Request A", "description": "secret" }),
        )
        .await
        .unwrap();

    let read: Value = client
        .get(CASES, created.incidentid, &["title"])
        .await
        .unwrap();
    let keys: Vec<&str> = read
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(keys.len(), 2, "got {keys:?}");
    assert!(keys.contains(&"title") && keys.contains(&"incidentid"));
}

#[tokio::test]
async fn binds_a_lookup_and_filters_on_it() {
    let client = start_mock().await.client();
    let alice: Value = client
        .create(CONTACTS, &json!({ "fullname": "Alice" }))
        .await
        .unwrap();
    let bob: Value = client
        .create(CONTACTS, &json!({ "fullname": "Bob" }))
        .await
        .unwrap();
    let alice_id: Uuid = alice["contactid"].as_str().unwrap().parse().unwrap();
    let bob_id: Uuid = bob["contactid"].as_str().unwrap().parse().unwrap();

    for (title, owner) in [("A1", alice_id), ("A2", alice_id), ("B1", bob_id)] {
        let (key, target) = lookup("primarycontactid", CONTACTS, owner);
        client
            .create::<_, Value>(CASES, &json!({ "title": title, key: target }))
            .await
            .unwrap();
    }

    let mine: Vec<Case> = client
        .list(
            CASES,
            &Query::new()
                .select(&["title", "_primarycontactid_value"])
                .filter(Filter::eq_guid("_primarycontactid_value", alice_id)),
        )
        .await
        .unwrap();
    let mut titles: Vec<_> = mine.iter().filter_map(|case| case.title.clone()).collect();
    titles.sort();
    assert_eq!(titles, ["A1", "A2"]);
    assert!(
        mine.iter()
            .all(|case| case.primary_contact == Some(alice_id))
    );
}

#[tokio::test]
async fn orders_and_limits_a_list() {
    let client = start_mock().await.client();
    for title in ["b", "a", "c"] {
        client
            .create::<_, Value>(CASES, &json!({ "title": title }))
            .await
            .unwrap();
    }
    let page: Vec<Case> = client
        .list(
            CASES,
            &Query::new()
                .select(&["title"])
                .order_by("title", Direction::Descending)
                .top(2),
        )
        .await
        .unwrap();
    let titles: Vec<_> = page
        .iter()
        .filter_map(|case| case.title.as_deref())
        .collect();
    assert_eq!(titles, ["c", "b"]);
}

#[tokio::test]
async fn a_value_with_a_quote_filters_literally() {
    let client = start_mock().await.client();
    client
        .create::<_, Value>(CASES, &json!({ "title": "it's" }))
        .await
        .unwrap();
    client
        .create::<_, Value>(CASES, &json!({ "title": "other" }))
        .await
        .unwrap();

    let found: Vec<Case> = client
        .list(
            CASES,
            &Query::new().filter(Filter::eq_string("title", "it's")),
        )
        .await
        .unwrap();
    assert_eq!(found.len(), 1);
}

#[tokio::test]
async fn updates_only_the_columns_it_is_given_and_never_creates() {
    let client = start_mock().await.client();
    let created: Case = client
        .create(CASES, &json!({ "title": "Before", "description": "kept" }))
        .await
        .unwrap();

    client
        .update(CASES, created.incidentid, &json!({ "title": "After" }))
        .await
        .unwrap();
    let read: Value = client.get(CASES, created.incidentid, &[]).await.unwrap();
    assert_eq!(read["title"], "After");
    assert_eq!(read["description"], "kept");

    let missing = client
        .update(CASES, Uuid::new_v4(), &json!({ "title": "x" }))
        .await
        .unwrap_err();
    assert!(matches!(missing, Error::NotFound), "got {missing:?}");
    let all: Vec<Value> = client.list(CASES, &Query::new()).await.unwrap();
    assert_eq!(all.len(), 1, "an update must not create a record");
}

#[tokio::test]
async fn stores_reads_and_removes_a_file() {
    let client = start_mock().await.client();
    let created: Case = client
        .create(CASES, &json!({ "title": "With plan" }))
        .await
        .unwrap();
    let id = created.incidentid;

    let missing = client
        .download_file(CASES, id, PLAN_COLUMN)
        .await
        .unwrap_err();
    assert!(matches!(missing, Error::NotFound), "got {missing:?}");

    client
        .upload_file(
            CASES,
            id,
            PLAN_COLUMN,
            "plan.pdf",
            reqwest::Body::from(b"%PDF-plan".to_vec()),
        )
        .await
        .unwrap();
    let file = client.download_file(CASES, id, PLAN_COLUMN).await.unwrap();
    assert_eq!(file.file_name.as_deref(), Some("plan.pdf"));
    assert_eq!(file.response.bytes().await.unwrap().as_ref(), b"%PDF-plan");

    client.delete_file(CASES, id, PLAN_COLUMN).await.unwrap();
    let gone = client
        .download_file(CASES, id, PLAN_COLUMN)
        .await
        .unwrap_err();
    assert!(matches!(gone, Error::NotFound), "got {gone:?}");
}

#[tokio::test]
async fn refuses_a_file_name_that_cannot_be_a_header() {
    let client = start_mock().await.client();
    let created: Case = client.create(CASES, &json!({})).await.unwrap();
    let error = client
        .upload_file(
            CASES,
            created.incidentid,
            PLAN_COLUMN,
            "bad\nname.pdf",
            reqwest::Body::from(vec![]),
        )
        .await
        .unwrap_err();
    assert!(matches!(error, Error::InvalidFileName), "got {error:?}");
}

#[tokio::test]
async fn reports_dataverses_status_and_error_code() {
    let rejected = Client::new(
        reqwest::Client::new(),
        start_mock().await.api(),
        StaticToken("not-the-token".into()),
    )
    .list::<Value>(CASES, &Query::new())
    .await
    .unwrap_err();
    match rejected {
        Error::Status { status, code } => {
            assert_eq!(status, StatusCode::UNAUTHORIZED);
            assert_eq!(code.as_deref(), Some("0x80072ee7"));
        }
        other => panic!("got {other:?}"),
    }
}

#[tokio::test]
async fn the_mock_can_be_emptied_between_tests() {
    let running = start_mock().await;
    let client = running.client();
    client.create::<_, Value>(CASES, &json!({})).await.unwrap();

    let reset = reqwest::Client::new()
        .post(format!("http://{}/__mock/reset", running.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(reset.status(), StatusCode::NO_CONTENT);
    assert!(
        client
            .list::<Value>(CASES, &Query::new())
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn an_error_never_carries_the_url_or_what_was_filtered_on() {
    // Nothing listens on the port, so this is a transport failure for a URL holding a value.
    let unused = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = unused.local_addr().unwrap().port();
    drop(unused);
    let client = Client::new(
        reqwest::Client::new(),
        Url::parse(&format!("http://127.0.0.1:{port}/api/data/v9.2/")).unwrap(),
        StaticToken(String::new()),
    );
    let error = client
        .list::<Value>(
            CASES,
            &Query::new().filter(Filter::eq_string("emailaddress1", "alice@example.org")),
        )
        .await
        .unwrap_err();
    let shown = format!("{error} {error:?}");
    assert!(!shown.contains("alice@example.org"), "leaked: {shown}");
    assert!(!shown.contains("emailaddress1"), "leaked: {shown}");
}

#[tokio::test]
async fn fetches_one_token_and_reuses_it() {
    let running = start_mock().await;
    let http = reqwest::Client::new();
    let client = Client::new(
        http.clone(),
        running.api(),
        ClientCredentials::new(
            http,
            ClientCredentialsConfig {
                token_url: running.token_url(),
                client_id: CLIENT_ID.into(),
                client_secret: CLIENT_SECRET.into(),
                scope: SCOPE.into(),
            },
        ),
    );

    for _ in 0..3 {
        client.create::<_, Value>(CASES, &json!({})).await.unwrap();
    }
    assert_eq!(running.state.token_requests(), 1);
}

#[tokio::test]
async fn refused_credentials_surface_as_a_token_error() {
    let running = start_mock().await;
    let http = reqwest::Client::new();
    let client = Client::new(
        http.clone(),
        running.api(),
        ClientCredentials::new(
            http,
            ClientCredentialsConfig {
                token_url: running.token_url(),
                client_id: CLIENT_ID.into(),
                client_secret: "wrong".into(),
                scope: SCOPE.into(),
            },
        ),
    );

    let error = client
        .list::<Value>(CASES, &Query::new())
        .await
        .unwrap_err();
    assert!(
        matches!(
            error,
            Error::Token(dataverse::TokenError::Rejected(StatusCode::UNAUTHORIZED))
        ),
        "got {error:?}"
    );
}
