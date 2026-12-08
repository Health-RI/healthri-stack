//! The request endpoints end to end: this server's real router and its real Dataverse store, over
//! HTTP, against `dataverse-mock`. Only the sign-in is faked (a header names the user), since the
//! Keycloak middleware needs a live realm and is covered where it lives, in `keycloak-auth`.

// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use auth_core::Principal;
use axum::extract::Request;
use axum::middleware::{self, Next};
use axum::response::Response;
use data_request_server::catalog::MetadataPointSparqlCatalog;
use data_request_server::request::ContactId;
use data_request_server::store::{
    ContactDirectory, DataverseCaseStore, DataverseClient, DataverseContactDirectory,
};
use data_request_server::{AppState, protected_router};
use dataverse::{ClientCredentials, ClientCredentialsConfig, lookup};
use dataverse_mock::{MockConfig, app};
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use url::Url;
use uuid::Uuid;

const SUBJECT_HEADER: &str = "x-test-subject";
const CLIENT_ID: &str = "test-client";
const CLIENT_SECRET: &str = "test-secret";
const DATASET: &str = "https://metadata-point.example/dataset/1";
const DATASET_TITLE: &str = "Cohort";
const CATALOG_LIMIT: usize = 16 * 1024;

/// Stands in for the Keycloak middleware: whoever the header names is signed in.
async fn fake_sign_in(mut request: Request, next: Next) -> Response {
    let subject = request
        .headers()
        .get(SUBJECT_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    if let Some(subject) = subject {
        request.extensions_mut().insert(Principal {
            email: Some(format!("{subject}@example.org")),
            display_name: Some(subject.clone()),
            subject,
            roles: std::collections::HashSet::new(),
        });
    }
    next.run(request).await
}

struct Harness {
    base: String,
    http: reqwest::Client,
    contacts: DataverseContactDirectory,
    dataverse: Arc<DataverseClient>,
}

async fn serve(router: axum::Router) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await });
    addr
}

fn dataverse_client(api: &str, token_url: &str) -> Arc<DataverseClient> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    let tokens = ClientCredentials::new(
        http.clone(),
        ClientCredentialsConfig {
            token_url: Url::parse(token_url).unwrap(),
            client_id: CLIENT_ID.into(),
            client_secret: CLIENT_SECRET.into(),
            scope: "https://org.example/.default".into(),
        },
    );
    Arc::new(dataverse::Client::new(
        http,
        Url::parse(api).unwrap(),
        tokens,
    ))
}

fn catalog(endpoints: Vec<Url>) -> MetadataPointSparqlCatalog {
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    MetadataPointSparqlCatalog::new(http, endpoints, CATALOG_LIMIT)
}

async fn serve_api(dataverse: &Arc<DataverseClient>, endpoints: Vec<Url>) -> String {
    let state = AppState {
        store: Arc::new(DataverseCaseStore::new(Arc::clone(dataverse))),
        contacts: Arc::new(DataverseContactDirectory::new(Arc::clone(dataverse))),
        datasets: Arc::new(catalog(endpoints)),
    };
    let (router, _) = protected_router()
        .route_layer(middleware::from_fn(fake_sign_in))
        .with_state(state)
        .split_for_parts();
    let addr = serve(axum::Router::new().nest("/api", router)).await;
    format!("http://{addr}/api")
}

async fn start() -> Harness {
    let (mock, _state) = app(MockConfig {
        client_id: CLIENT_ID.into(),
        client_secret: CLIENT_SECRET.into(),
    });
    let mock_addr = serve(mock).await;
    let dataverse = dataverse_client(
        &format!("http://{mock_addr}/api/data/v9.2/"),
        &format!("http://{mock_addr}/tenant/oauth2/v2.0/token"),
    );
    let metadata_point = support::StubMetadataPoint::start(&[(DATASET, Some(DATASET_TITLE))]).await;
    Harness {
        base: serve_api(&dataverse, vec![metadata_point.endpoint()]).await,
        http: reqwest::Client::new(),
        contacts: DataverseContactDirectory::new(Arc::clone(&dataverse)),
        dataverse,
    }
}

impl Harness {
    async fn send(
        &self,
        method: Method,
        path: &str,
        user: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut request = self
            .http
            .request(method, format!("{}{path}", self.base))
            .header(SUBJECT_HEADER, user);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        let body = response.json().await.unwrap_or(Value::Null);
        (status, body)
    }

    async fn get(&self, path: &str, user: &str) -> (StatusCode, Value) {
        self.send(Method::GET, path, user, None).await
    }

    async fn put(&self, path: &str, user: &str, body: Value) -> (StatusCode, Value) {
        self.send(Method::PUT, path, user, Some(body)).await
    }

    async fn post(&self, path: &str, user: &str, body: Option<Value>) -> (StatusCode, Value) {
        self.send(Method::POST, path, user, body).await
    }

    /// Starts a draft as `user` and returns its id.
    async fn draft(&self, user: &str) -> String {
        let (status, body) = self
            .post(
                "/requests",
                user,
                Some(json!({ "dataset_identifier": DATASET })),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["id"].as_str().unwrap().to_owned()
    }

    /// Fills every section so that the request can be submitted.
    async fn fill(&self, id: &str, user: &str) {
        let sections = [
            (
                "requestor",
                json!({ "requester_kind": "natural_person", "email": "a@example.org" }),
            ),
            (
                "project",
                json!({
                    "title": "T", "purpose": "research", "purpose_of_project": "P",
                    "dataset_description": "D", "data_kind": "anonymous", "linked_to_other_sources": false
                }),
            ),
            (
                "approvals",
                json!({
                    "institute_approval": true, "ethics_approval": false,
                    "has_research_proposal": false, "has_dmp": false
                }),
            ),
            ("spe", json!({ "use_health_ri_spe": true })),
            (
                "confirmation",
                json!({
                    "outcome_measures": "M", "terms_accepted": true, "information_correct": true
                }),
            ),
        ];
        for (section, body) in sections {
            let (status, response) = self
                .put(&format!("/requests/{id}/{section}"), user, body)
                .await;
            assert_eq!(status, StatusCode::OK, "{section}: {response}");
        }
    }

    /// What staff do in Dataverse: assign a request to a provider.
    async fn assign(&self, id: &str, provider: &str) {
        let contact = self
            .contacts
            .resolve(&Principal {
                subject: provider.to_owned(),
                email: None,
                display_name: None,
                roles: std::collections::HashSet::new(),
            })
            .await
            .unwrap();
        let ContactId(contact) = contact;
        let (key, target) = lookup("gacheal_applicationreviewerid", "contacts", contact);
        self.dataverse
            .update(
                "incidents",
                Uuid::parse_str(id).unwrap(),
                &json!({ key: target }),
            )
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn a_draft_is_created_filled_in_section_by_section_and_read_back() {
    let h = start().await;
    let id = h.draft("alice").await;

    let (status, request) = h.get(&format!("/requests/{id}"), "alice").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(request["status"], "draft");
    assert_eq!(request["can_edit"], true);
    assert_eq!(request["dataset"]["identifier"], DATASET);
    // The title is the catalog's, not something the caller supplied.
    assert_eq!(request["dataset"]["title"], DATASET_TITLE);
    assert!(
        request["ticket_number"]
            .as_str()
            .unwrap()
            .starts_with("CAS-")
    );

    let (status, request) = h
        .put(
            &format!("/requests/{id}/project"),
            "alice",
            json!({ "title": "My project", "purpose": "policy", "data_kind": "pseudonymous", "linked_to_other_sources": true }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{request}");
    assert_eq!(request["project"]["title"], "My project");
    assert_eq!(request["project"]["purpose"], "policy");
    assert_eq!(request["project"]["data_kind"], "pseudonymous");
    assert_eq!(request["project"]["linked_to_other_sources"], true);
    // Another section is untouched.
    assert_eq!(request["requestor"]["email"], Value::Null);
}

#[tokio::test]
async fn saving_a_section_replaces_it_so_a_field_left_out_is_cleared() {
    let h = start().await;
    let id = h.draft("alice").await;
    h.put(
        &format!("/requests/{id}/project"),
        "alice",
        json!({ "title": "One", "purpose_of_project": "Why" }),
    )
    .await;

    let (_, request) = h
        .put(
            &format!("/requests/{id}/project"),
            "alice",
            json!({ "title": "Two" }),
        )
        .await;
    assert_eq!(request["project"]["title"], "Two");
    assert_eq!(request["project"]["purpose_of_project"], Value::Null);
}

#[tokio::test]
async fn a_person_sees_only_their_own_requests_in_the_list() {
    let h = start().await;
    let mine = h.draft("alice").await;
    h.draft("bob").await;

    let (status, list) = h.get("/requests", "alice").await;
    assert_eq!(status, StatusCode::OK);
    let ids: Vec<_> = list
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [mine.as_str()]);
}

#[tokio::test]
async fn someone_elses_request_looks_like_one_that_does_not_exist() {
    let h = start().await;
    let id = h.draft("alice").await;

    let (status, _) = h.get(&format!("/requests/{id}"), "bob").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = h
        .put(
            &format!("/requests/{id}/project"),
            "bob",
            json!({ "title": "mine now" }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = h.post(&format!("/requests/{id}/submit"), "bob", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = h
        .get(&format!("/requests/{}", Uuid::new_v4()), "alice")
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // And Bob changed nothing.
    let (_, request) = h.get(&format!("/requests/{id}"), "alice").await;
    assert_eq!(request["project"]["title"], Value::Null);
}

#[tokio::test]
async fn a_provider_sees_what_is_assigned_to_them_and_cannot_change_it() {
    let h = start().await;
    let assigned = h.draft("alice").await;
    h.draft("alice").await;
    h.assign(&assigned, "provider").await;

    let (status, list) = h.get("/assigned-requests", "provider").await;
    assert_eq!(status, StatusCode::OK);
    let ids: Vec<_> = list
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [assigned.as_str()]);

    let (status, _) = h.get(&format!("/requests/{assigned}"), "provider").await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = h
        .put(
            &format!("/requests/{assigned}/project"),
            "provider",
            json!({ "title": "x" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = h
        .post(&format!("/requests/{assigned}/submit"), "provider", None)
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Being a provider on one request gives no view of the others, nor a list of "my" requests.
    let (_, mine) = h.get("/requests", "provider").await;
    assert!(mine.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn submitting_an_incomplete_request_lists_what_is_missing() {
    let h = start().await;
    let id = h.draft("alice").await;

    let (status, body) = h
        .post(&format!("/requests/{id}/submit"), "alice", None)
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let fields: Vec<_> = body["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["field"].as_str().unwrap())
        .collect();
    for expected in [
        "requestor.requester_kind",
        "project.title",
        "approvals.has_dmp",
        "spe.use_health_ri_spe",
        "confirmation.information_correct",
    ] {
        assert!(
            fields.contains(&expected),
            "{expected} missing from {fields:?}"
        );
    }
    let (_, request) = h.get(&format!("/requests/{id}"), "alice").await;
    assert_eq!(request["status"], "draft");
}

#[tokio::test]
async fn a_submitted_request_is_read_only_for_its_requester() {
    let h = start().await;
    let id = h.draft("alice").await;
    h.fill(&id, "alice").await;

    let (status, request) = h
        .post(&format!("/requests/{id}/submit"), "alice", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{request}");
    assert_eq!(request["status"], "submitted");

    let (status, _) = h
        .put(
            &format!("/requests/{id}/project"),
            "alice",
            json!({ "title": "late edit" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = h
        .post(&format!("/requests/{id}/submit"), "alice", None)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, request) = h.get(&format!("/requests/{id}"), "alice").await;
    assert_eq!(request["project"]["title"], "T");
}

#[tokio::test]
async fn a_malformed_answer_is_refused_and_nothing_is_saved() {
    let h = start().await;
    let id = h.draft("alice").await;

    let (status, body) = h
        .put(
            &format!("/requests/{id}/requestor"),
            "alice",
            json!({ "first_name": "Ada", "email": "not-an-email", "phone": "0612345678" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let fields: Vec<_> = body["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["field"].as_str().unwrap())
        .collect();
    assert_eq!(fields, ["requestor.email", "requestor.phone"]);

    let (_, request) = h.get(&format!("/requests/{id}"), "alice").await;
    assert_eq!(request["requestor"]["first_name"], Value::Null);
}

#[tokio::test]
async fn a_request_must_name_a_dataset_the_catalog_knows() {
    let h = start().await;

    let (status, body) = h
        .post(
            "/requests",
            "alice",
            Some(json!({ "dataset_identifier": "https://metadata-point.example/dataset/nope" })),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert!(body["error"].as_str().unwrap().contains("not found"));

    let (status, body) = h
        .post(
            "/requests",
            "alice",
            Some(json!({ "dataset_identifier": "not an iri" })),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["problems"][0]["field"], "dataset_identifier");

    // Nothing was created by either.
    let (_, list) = h.get("/requests", "alice").await;
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn a_dataset_can_be_looked_up_before_a_request_is_started() {
    let h = start().await;
    let iri = urlencoding(DATASET);

    let (status, found) = h
        .get(&format!("/datasets/resolve?iri={iri}"), "alice")
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(found["identifier"], DATASET);
    assert_eq!(found["title"], DATASET_TITLE);

    let (status, _) = h
        .get(
            "/datasets/resolve?iri=https%3A%2F%2Fmetadata-point.example%2Fdataset%2Fnope",
            "alice",
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = h.get("/datasets/resolve?iri=nope", "alice").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn when_no_catalog_answers_a_request_cannot_be_started_and_says_why() {
    let (mock, _state) = app(MockConfig {
        client_id: CLIENT_ID.into(),
        client_secret: CLIENT_SECRET.into(),
    });
    let mock_addr = serve(mock).await;
    let dataverse = dataverse_client(
        &format!("http://{mock_addr}/api/data/v9.2/"),
        &format!("http://{mock_addr}/tenant/oauth2/v2.0/token"),
    );
    let base = serve_api(&dataverse, vec![support::unreachable_endpoint()]).await;

    let response = reqwest::Client::new()
        .post(format!("{base}/requests"))
        .header(SUBJECT_HEADER, "alice")
        .json(&json!({ "dataset_identifier": DATASET }))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
    assert!(
        response
            .text()
            .await
            .unwrap()
            .contains("catalog is unavailable")
    );
}

/// Percent-encodes a value for a query string, enough for the identifiers used here.
fn urlencoding(text: &str) -> String {
    Url::parse_with_params("http://x/", [("q", text)])
        .unwrap()
        .query()
        .unwrap()[2..]
        .to_owned()
}

#[tokio::test]
async fn a_body_with_a_field_the_section_does_not_have_is_refused() {
    let h = start().await;
    let id = h.draft("alice").await;
    let (status, _) = h
        .put(
            &format!("/requests/{id}/project"),
            "alice",
            json!({ "titel": "typo" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn a_request_without_a_signed_in_user_is_refused() {
    let h = start().await;
    let response = h
        .http
        .get(format!("{}/requests", h.base))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn the_same_person_is_the_same_contact_every_time() {
    let h = start().await;
    h.draft("alice").await;
    h.draft("alice").await;

    let (_, list) = h.get("/requests", "alice").await;
    assert_eq!(list.as_array().unwrap().len(), 2);
    let contacts: Vec<Value> = h
        .dataverse
        .list("contacts", &dataverse::Query::new())
        .await
        .unwrap();
    assert_eq!(contacts.len(), 1, "one person must not become two contacts");
}

#[tokio::test]
async fn when_dataverse_is_unreachable_the_answer_is_a_bad_gateway_without_details() {
    // Nothing listens on this port.
    let unused = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = unused.local_addr().unwrap().port();
    drop(unused);
    let dataverse = dataverse_client(
        &format!("http://127.0.0.1:{port}/api/data/v9.2/"),
        &format!("http://127.0.0.1:{port}/tenant/oauth2/v2.0/token"),
    );
    let base = serve_api(&dataverse, Vec::new()).await;

    let response = reqwest::Client::new()
        .get(format!("{base}/requests"))
        .header(SUBJECT_HEADER, "alice")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
    let body = response.text().await.unwrap();
    assert!(!body.contains("127.0.0.1"), "leaked: {body}");
}

#[tokio::test]
async fn a_request_says_what_is_still_missing_and_whether_the_caller_may_edit() {
    let h = start().await;
    let id = h.draft("alice").await;
    h.assign(&id, "provider").await;

    let (_, request) = h.get(&format!("/requests/{id}"), "alice").await;
    let missing = |request: &Value| -> Vec<String> {
        request["missing"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["field"].as_str().unwrap().to_owned())
            .collect()
    };
    assert!(missing(&request).contains(&"project.title".to_owned()));

    h.fill(&id, "alice").await;
    let (_, request) = h.get(&format!("/requests/{id}"), "alice").await;
    assert!(missing(&request).is_empty(), "{:?}", missing(&request));
    assert_eq!(request["can_edit"], true);

    // A provider reads it, and is told it is not theirs to change.
    let (_, as_provider) = h.get(&format!("/requests/{id}"), "provider").await;
    assert_eq!(as_provider["can_edit"], false);

    // And once submitted it is no longer editable by anyone.
    let (_, submitted) = h
        .post(&format!("/requests/{id}/submit"), "alice", None)
        .await;
    assert_eq!(submitted["can_edit"], false);
}

mod attachments {
    use super::*;

    const PDF: &str = "application/pdf";

    impl Harness {
        async fn put_file(
            &self,
            id: &str,
            kind: &str,
            user: &str,
            name: Option<&str>,
            content_type: &str,
            bytes: Vec<u8>,
        ) -> (StatusCode, Value) {
            let mut request = self
                .http
                .put(format!("{}/requests/{id}/attachments/{kind}", self.base))
                .header(SUBJECT_HEADER, user)
                .header("content-type", content_type)
                .body(bytes);
            if let Some(name) = name {
                request = request.header("x-file-name", name);
            }
            let response = request.send().await.unwrap();
            let status = response.status();
            (status, response.json().await.unwrap_or(Value::Null))
        }

        async fn get_file(&self, id: &str, kind: &str, user: &str) -> reqwest::Response {
            self.http
                .get(format!("{}/requests/{id}/attachments/{kind}", self.base))
                .header(SUBJECT_HEADER, user)
                .send()
                .await
                .unwrap()
        }
    }

    #[tokio::test]
    async fn an_uploaded_document_is_listed_and_comes_back_byte_for_byte_as_a_download() {
        let h = start().await;
        let id = h.draft("alice").await;
        let content = b"%PDF-1.7 the plan".to_vec();

        let (status, request) = h
            .put_file(
                &id,
                "dmp",
                "alice",
                Some("plan v2.pdf"),
                PDF,
                content.clone(),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{request}");
        assert_eq!(
            request["attachments"],
            json!([{ "kind": "dmp", "file_name": "plan v2.pdf" }])
        );

        let download = h.get_file(&id, "dmp", "alice").await;
        assert_eq!(download.status(), StatusCode::OK);
        let headers = download.headers().clone();
        assert_eq!(
            headers["content-disposition"],
            "attachment; filename=\"plan v2.pdf\""
        );
        assert_eq!(headers["x-content-type-options"], "nosniff");
        assert_eq!(headers["cache-control"], "no-store");
        assert_eq!(headers["content-type"], "application/octet-stream");
        assert_eq!(download.bytes().await.unwrap().to_vec(), content);
    }

    #[tokio::test]
    async fn a_new_upload_replaces_the_one_of_that_kind_and_kinds_are_independent() {
        let h = start().await;
        let id = h.draft("alice").await;
        h.put_file(&id, "dmp", "alice", Some("one.pdf"), PDF, b"1".to_vec())
            .await;
        h.put_file(
            &id,
            "approvals",
            "alice",
            Some("approval.pdf"),
            PDF,
            b"a".to_vec(),
        )
        .await;
        let (_, request) = h
            .put_file(&id, "dmp", "alice", Some("two.pdf"), PDF, b"2".to_vec())
            .await;

        let mut names: Vec<_> = request["attachments"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a["file_name"].as_str().unwrap().to_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["approval.pdf", "two.pdf"]);
    }

    #[tokio::test]
    async fn a_document_can_be_removed() {
        let h = start().await;
        let id = h.draft("alice").await;
        h.put_file(&id, "dmp", "alice", Some("plan.pdf"), PDF, b"x".to_vec())
            .await;

        let (status, request) = h
            .send(
                Method::DELETE,
                &format!("/requests/{id}/attachments/dmp"),
                "alice",
                None,
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(request["attachments"], json!([]));
        assert_eq!(
            h.get_file(&id, "dmp", "alice").await.status(),
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn a_file_of_a_kind_that_is_not_accepted_is_refused() {
        let h = start().await;
        let id = h.draft("alice").await;
        for bad in ["text/html", "image/svg+xml", "application/octet-stream", ""] {
            let (status, _) = h
                .put_file(&id, "dmp", "alice", Some("x.pdf"), bad, b"x".to_vec())
                .await;
            assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE, "{bad}");
        }
        let (_, request) = h.get(&format!("/requests/{id}"), "alice").await;
        assert_eq!(request["attachments"], json!([]));
    }

    #[tokio::test]
    async fn a_file_over_the_size_limit_is_refused_before_it_is_read() {
        let h = start().await;
        let id = h.draft("alice").await;
        let too_big = vec![0_u8; data_request_server::attachment::MAX_ATTACHMENT_BYTES + 1];
        let (status, _) = h
            .put_file(&id, "dmp", "alice", Some("big.pdf"), PDF, too_big)
            .await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    async fn a_file_must_come_with_a_usable_name_and_the_name_is_made_safe() {
        let h = start().await;
        let id = h.draft("alice").await;

        let (status, body) = h
            .put_file(&id, "dmp", "alice", None, PDF, b"x".to_vec())
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body["problems"][0]["field"], "file_name");

        let (_, request) = h
            .put_file(
                &id,
                "dmp",
                "alice",
                Some("../../etc/passwd.pdf"),
                PDF,
                b"x".to_vec(),
            )
            .await;
        assert_eq!(request["attachments"][0]["file_name"], "_.._etc_passwd.pdf");
    }

    #[tokio::test]
    async fn only_the_requester_changes_documents_and_only_while_it_is_a_draft() {
        let h = start().await;
        let id = h.draft("alice").await;
        h.assign(&id, "provider").await;
        h.put_file(&id, "dmp", "alice", Some("plan.pdf"), PDF, b"x".to_vec())
            .await;

        let (status, _) = h
            .put_file(&id, "dmp", "provider", Some("x.pdf"), PDF, b"y".to_vec())
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = h
            .send(
                Method::DELETE,
                &format!("/requests/{id}/attachments/dmp"),
                "provider",
                None,
            )
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = h
            .put_file(&id, "dmp", "bob", Some("x.pdf"), PDF, b"y".to_vec())
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        h.fill(&id, "alice").await;
        h.post(&format!("/requests/{id}/submit"), "alice", None)
            .await;
        let (status, _) = h
            .put_file(&id, "dmp", "alice", Some("late.pdf"), PDF, b"z".to_vec())
            .await;
        assert_eq!(status, StatusCode::CONFLICT);
        let (status, _) = h
            .send(
                Method::DELETE,
                &format!("/requests/{id}/attachments/dmp"),
                "alice",
                None,
            )
            .await;
        assert_eq!(status, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn its_requester_and_assigned_provider_can_download_and_nobody_else() {
        let h = start().await;
        let id = h.draft("alice").await;
        h.assign(&id, "provider").await;
        h.put_file(
            &id,
            "dmp",
            "alice",
            Some("plan.pdf"),
            PDF,
            b"secret plan".to_vec(),
        )
        .await;

        assert_eq!(
            h.get_file(&id, "dmp", "alice").await.status(),
            StatusCode::OK
        );
        assert_eq!(
            h.get_file(&id, "dmp", "provider").await.status(),
            StatusCode::OK
        );
        assert_eq!(
            h.get_file(&id, "dmp", "bob").await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            h.get_file(&id, "approvals", "alice").await.status(),
            StatusCode::NOT_FOUND
        );
    }
}

mod comments {
    use super::*;

    #[tokio::test]
    async fn a_requester_and_their_provider_talk_on_a_request_oldest_first() {
        let h = start().await;
        let id = h.draft("alice").await;
        h.assign(&id, "provider").await;
        let path = format!("/requests/{id}/comments");

        let (status, first) = h
            .post(
                &path,
                "provider",
                Some(json!({ "text": "Please add the DMP." })),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{first}");
        assert_eq!(first["author"], "provider");
        h.post(&path, "alice", Some(json!({ "text": "Added." })))
            .await;

        for user in ["alice", "provider"] {
            let (status, thread) = h.get(&path, user).await;
            assert_eq!(status, StatusCode::OK);
            let texts: Vec<_> = thread
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c["text"].as_str().unwrap())
                .collect();
            assert_eq!(texts, ["Please add the DMP.", "Added."], "as {user}");
            assert!(thread[0]["created_on"].is_string());
        }
    }

    #[tokio::test]
    async fn a_conversation_belongs_to_its_request() {
        let h = start().await;
        let one = h.draft("alice").await;
        let two = h.draft("alice").await;
        h.post(
            &format!("/requests/{one}/comments"),
            "alice",
            Some(json!({ "text": "About one" })),
        )
        .await;

        let (_, thread) = h.get(&format!("/requests/{two}/comments"), "alice").await;
        assert!(thread.as_array().unwrap().is_empty());
    }

    #[tokio::test]
    async fn anyone_else_cannot_read_or_write_the_conversation() {
        let h = start().await;
        let id = h.draft("alice").await;
        let path = format!("/requests/{id}/comments");
        h.post(&path, "alice", Some(json!({ "text": "Private" })))
            .await;

        let (status, _) = h.get(&path, "bob").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = h.post(&path, "bob", Some(json!({ "text": "Hi" }))).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (_, thread) = h.get(&path, "alice").await;
        assert_eq!(thread.as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn an_empty_comment_is_refused() {
        let h = start().await;
        let id = h.draft("alice").await;
        let (status, body) = h
            .post(
                &format!("/requests/{id}/comments"),
                "alice",
                Some(json!({ "text": "   " })),
            )
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body["problems"][0]["field"], "comment.text");
    }

    #[tokio::test]
    async fn the_conversation_stays_open_after_the_request_is_submitted() {
        let h = start().await;
        let id = h.draft("alice").await;
        h.fill(&id, "alice").await;
        h.post(&format!("/requests/{id}/submit"), "alice", None)
            .await;

        let (status, _) = h
            .post(
                &format!("/requests/{id}/comments"),
                "alice",
                Some(json!({ "text": "Any news?" })),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED);
    }
}
