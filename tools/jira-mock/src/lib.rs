//! An in-memory stand-in for the slice of the Jira Cloud REST API (v3) that `po-box-server`
//! uses, for local development and for that service's tests.
//!
//! # What it does
//!
//! Every route needs an `Authorization: Basic …` header (any value, unless a test pins one).
//!
//! - `GET /rest/api/3/user/search?query=` finds users whose email or display name contains the
//!   query. A user marked `email_hidden` has no `emailAddress` in the answer and cannot be found
//!   by email, as when an organisation's privacy settings hide it.
//! - `GET /rest/api/3/search/jql?jql=&maxResults=&nextPageToken=` understands only the one query
//!   shape the server sends: `project = X`, `issuetype = Epic`, optionally `statusCategory !=
//!   Done`, ordered by summary. It pages with `nextPageToken` as the real endpoint does.
//! - `POST /rest/api/3/issue` creates an issue and answers `201 {id, key, self}`. It refuses with
//!   `400 {errorMessages, errors}` an unknown project, an issue type the project does not have, an
//!   empty summary, a description that is not an Atlassian Document Format document, an unknown
//!   reporter account, and a `parent` that is not an open epic of the same project.
//! - `POST /rest/api/3/issue/{key}/watchers` takes the account id as a JSON string and answers
//!   `204`.
//! - `GET /__mock/issues` lists what was created, for a person or an end-to-end test to look at.
//!
//! [`Mock`] offers the same dataset editing, plus failure injection, to Rust tests. The binary
//! loads a fixture (see `fixtures/jira.json`) at startup.
//!
//! # What it is not
//!
//! It is not Jira: no workflows, permissions, required custom fields, field screens or rate
//! limits, and its JQL is the one shape above. What it proves is the server's behaviour against
//! the documented request and response shapes, not that a real project's configuration accepts
//! the ticket. That needs one run against a sandbox project.

// Each handler holds the state's lock for the whole of its (tiny) body on purpose: one handler is
// one atomic step of the mocked service.
#![allow(clippy::significant_drop_tightening)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

const DEFAULT_PAGE_SIZE: usize = 50;
const MAX_PAGE_SIZE: usize = 100;
const FIRST_ISSUE_NUMBER: u64 = 100;
const EPIC_ISSUE_TYPE: &str = "Epic";
const AVATAR_SIZE: &str = "48x48";

const fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
pub struct User {
    pub account_id: String,
    pub display_name: String,
    pub email: String,
    #[serde(default = "yes")]
    pub active: bool,
    #[serde(default)]
    pub email_hidden: bool,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Project {
    pub key: String,
    pub issue_types: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Epic {
    pub key: String,
    pub project: String,
    pub summary: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Default, Deserialize)]
struct Fixture {
    #[serde(default)]
    users: Vec<User>,
    #[serde(default)]
    projects: Vec<Project>,
    #[serde(default)]
    epics: Vec<Epic>,
}

/// An issue the mock was asked to create.
#[derive(Debug, Clone)]
pub struct Issue {
    pub key: String,
    pub project: String,
    pub issue_type: String,
    pub summary: String,
    pub description: Value,
    pub reporter_account_id: String,
    pub labels: Vec<String>,
    pub parent: Option<String>,
}

#[derive(Debug, Default)]
struct Inner {
    users: Vec<User>,
    projects: Vec<Project>,
    epics: Vec<Epic>,
    issues: Vec<Issue>,
    watchers: BTreeMap<String, Vec<String>>,
    next_number: BTreeMap<String, u64>,
    expected_authorization: Option<String>,
    fail_create_with: Option<u16>,
}

/// A handle on the mock's data, for Rust tests and for loading the binary's fixture.
#[derive(Debug, Clone, Default)]
pub struct Mock(Arc<Mutex<Inner>>);

impl Mock {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn add_user(&self, user: User) {
        self.lock().users.push(user);
    }

    pub fn add_project(&self, key: &str, issue_types: &[&str]) {
        self.lock().projects.push(Project {
            key: key.to_owned(),
            issue_types: issue_types.iter().map(|t| (*t).to_owned()).collect(),
        });
    }

    pub fn add_epic(&self, key: &str, project: &str, summary: &str, done: bool) {
        self.lock().epics.push(Epic {
            key: key.to_owned(),
            project: project.to_owned(),
            summary: summary.to_owned(),
            done,
        });
    }

    /// Loads users, projects and epics from a JSON fixture.
    ///
    /// # Errors
    ///
    /// When the text is not a valid fixture.
    pub fn load_json(&self, text: &str) -> Result<(), serde_json::Error> {
        let fixture: Fixture = serde_json::from_str(text)?;
        let mut inner = self.lock();
        inner.users.extend(fixture.users);
        inner.projects.extend(fixture.projects);
        inner.epics.extend(fixture.epics);
        drop(inner);
        Ok(())
    }

    /// Makes every `POST /rest/api/3/issue` answer this status until cleared with `None`.
    pub fn fail_create_with(&self, status: Option<u16>) {
        self.lock().fail_create_with = status;
    }

    /// Demands this exact `Authorization` header value on every route.
    pub fn expect_authorization(&self, value: &str) {
        self.lock().expected_authorization = Some(value.to_owned());
    }

    /// The issues created so far, oldest first.
    #[must_use]
    pub fn issues(&self) -> Vec<Issue> {
        self.lock().issues.clone()
    }

    /// The account ids watching an issue.
    #[must_use]
    pub fn watchers(&self, key: &str) -> Vec<String> {
        self.lock().watchers.get(key).cloned().unwrap_or_default()
    }
}

/// The mock's router and a handle on its data.
pub fn app() -> (Router, Mock) {
    let mock = Mock::default();
    let router = Router::new()
        .route("/rest/api/3/user/search", get(search_users))
        .route("/rest/api/3/search/jql", get(search_issues))
        .route("/rest/api/3/issue", post(create_issue))
        .route("/rest/api/3/issue/{key}/watchers", post(add_watcher))
        .route("/__mock/issues", get(list_issues))
        .with_state(mock.clone());
    (router, mock)
}

fn jira_error(status: StatusCode, message: &str) -> Response {
    (
        status,
        Json(json!({"errorMessages": [message], "errors": {}})),
    )
        .into_response()
}

fn field_error(field: &str, message: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({"errorMessages": [], "errors": {field: message}})),
    )
        .into_response()
}

/// The `401` to answer with when the request is not authenticated as expected.
fn unauthorized(mock: &Mock, headers: &HeaderMap) -> Option<Response> {
    let sent = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    let accepted = sent.is_some_and(|sent| {
        sent.starts_with("Basic ")
            && mock
                .lock()
                .expected_authorization
                .as_deref()
                .is_none_or(|expected| expected == sent)
    });
    (!accepted).then(|| {
        jira_error(
            StatusCode::UNAUTHORIZED,
            "Client must be authenticated to access this resource.",
        )
    })
}

fn user_json(user: &User) -> Value {
    let mut value = json!({
        "accountId": user.account_id,
        "accountType": "atlassian",
        "displayName": user.display_name,
        "active": user.active,
    });
    if !user.email_hidden {
        value["emailAddress"] = json!(user.email);
    }
    if let Some(avatar) = &user.avatar_url {
        value["avatarUrls"] = json!({ AVATAR_SIZE: avatar });
    }
    value
}

#[derive(Debug, Deserialize)]
struct UserSearch {
    query: String,
}

async fn search_users(
    State(mock): State<Mock>,
    headers: HeaderMap,
    Query(search): Query<UserSearch>,
) -> Response {
    if let Some(response) = unauthorized(&mock, &headers) {
        return response;
    }
    let query = search.query.to_lowercase();
    let found: Vec<Value> = mock
        .lock()
        .users
        .iter()
        .filter(|user| {
            (!user.email_hidden && user.email.to_lowercase().contains(&query))
                || user.display_name.to_lowercase().contains(&query)
        })
        .map(user_json)
        .collect();
    Json(found).into_response()
}

/// The value after `key =` (or `key !=`) in a JQL string, without quotes.
fn jql_value(jql: &str, key: &str, operator: &str) -> Option<String> {
    let lower = jql.to_lowercase();
    let needle = format!("{key} {operator} ");
    let start = lower.find(&needle)? + needle.len();
    let word = jql[start..].split_whitespace().next()?;
    Some(word.trim_matches('"').to_owned())
}

#[derive(Debug, Deserialize)]
struct IssueSearch {
    jql: String,
    #[serde(rename = "maxResults")]
    max_results: Option<usize>,
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
}

async fn search_issues(
    State(mock): State<Mock>,
    headers: HeaderMap,
    Query(search): Query<IssueSearch>,
) -> Response {
    if let Some(response) = unauthorized(&mock, &headers) {
        return response;
    }
    let Some(project) = jql_value(&search.jql, "project", "=") else {
        return jira_error(
            StatusCode::BAD_REQUEST,
            "The mock needs `project = X` in the JQL.",
        );
    };
    let only_epics = jql_value(&search.jql, "issuetype", "=")
        .is_some_and(|value| value.eq_ignore_ascii_case(EPIC_ISSUE_TYPE));
    let open_only = search.jql.to_lowercase().contains("statuscategory != done");
    if !only_epics {
        return jira_error(StatusCode::BAD_REQUEST, "The mock only searches epics.");
    }

    let mut epics: Vec<Epic> = mock
        .lock()
        .epics
        .iter()
        .filter(|epic| epic.project == project && !(open_only && epic.done))
        .cloned()
        .collect();
    epics.sort_by(|a, b| a.summary.cmp(&b.summary).then_with(|| a.key.cmp(&b.key)));

    let size = search
        .max_results
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let start: usize = search
        .next_page_token
        .as_deref()
        .and_then(|token| token.parse().ok())
        .unwrap_or(0);
    let page: Vec<Value> = epics
        .iter()
        .skip(start)
        .take(size)
        .enumerate()
        .map(|(offset, epic)| {
            json!({
                "id": (start + offset + 1).to_string(),
                "key": epic.key,
                "fields": {"summary": epic.summary},
            })
        })
        .collect();
    let end = start + page.len();
    let mut body = json!({"issues": page, "isLast": end >= epics.len()});
    if end < epics.len() {
        body["nextPageToken"] = json!(end.to_string());
    }
    Json(body).into_response()
}

async fn create_issue(
    State(mock): State<Mock>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Some(response) = unauthorized(&mock, &headers) {
        return response;
    }
    let mut inner = mock.lock();
    if let Some(status) = inner.fail_create_with {
        return jira_error(
            StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            "Injected failure.",
        );
    }

    let fields = &body["fields"];
    let project_key = fields["project"]["key"].as_str().unwrap_or_default();
    let Some(project) = inner.projects.iter().find(|p| p.key == project_key) else {
        return field_error("project", "project is required");
    };
    let issue_type = fields["issuetype"]["name"].as_str().unwrap_or_default();
    if !project.issue_types.iter().any(|t| t == issue_type) {
        return field_error("issuetype", "valid issue type is required");
    }
    let summary = fields["summary"].as_str().unwrap_or_default().trim();
    if summary.is_empty() {
        return field_error("summary", "You must specify a summary of the issue.");
    }
    let description = &fields["description"];
    if description["type"] != "doc"
        || description["version"] != 1
        || !description["content"].is_array()
    {
        return field_error(
            "description",
            "Operation value must be an Atlassian Document",
        );
    }
    let reporter = fields["reporter"]["accountId"].as_str().unwrap_or_default();
    if !inner.users.iter().any(|u| u.account_id == reporter) {
        return field_error("reporter", "The reporter specified is not a user");
    }
    let labels: Vec<String> = fields["labels"]
        .as_array()
        .map(|labels| {
            labels
                .iter()
                .filter_map(|label| label.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let parent = fields["parent"]["key"].as_str().map(str::to_owned);
    if let Some(parent_key) = &parent {
        let open_epic = inner
            .epics
            .iter()
            .any(|e| &e.key == parent_key && e.project == project_key && !e.done);
        if !open_epic {
            return field_error(
                "parent",
                "Given parent is not an open epic of this project.",
            );
        }
    }

    let project_key = project_key.to_owned();
    let number = inner
        .next_number
        .entry(project_key.clone())
        .or_insert(FIRST_ISSUE_NUMBER);
    let key = format!("{project_key}-{number}");
    *number += 1;
    let id = 10_000 + inner.issues.len();
    inner.issues.push(Issue {
        key: key.clone(),
        project: project_key,
        issue_type: issue_type.to_owned(),
        summary: summary.to_owned(),
        description: description.clone(),
        reporter_account_id: reporter.to_owned(),
        labels,
        parent,
    });
    (
        StatusCode::CREATED,
        Json(json!({"id": id.to_string(), "key": key, "self": format!("/rest/api/3/issue/{id}")})),
    )
        .into_response()
}

async fn add_watcher(
    State(mock): State<Mock>,
    headers: HeaderMap,
    Path(key): Path<String>,
    Json(account_id): Json<String>,
) -> Response {
    if let Some(response) = unauthorized(&mock, &headers) {
        return response;
    }
    let mut inner = mock.lock();
    if !inner.issues.iter().any(|issue| issue.key == key) {
        return jira_error(
            StatusCode::NOT_FOUND,
            "Issue does not exist or you do not have permission to see it.",
        );
    }
    inner.watchers.entry(key).or_default().push(account_id);
    StatusCode::NO_CONTENT.into_response()
}

async fn list_issues(State(mock): State<Mock>) -> Json<Value> {
    let inner = mock.lock();
    let issues: Vec<Value> = inner
        .issues
        .iter()
        .map(|issue| {
            json!({
                "key": issue.key,
                "project": issue.project,
                "issue_type": issue.issue_type,
                "summary": issue.summary,
                "description": issue.description,
                "reporter_account_id": issue.reporter_account_id,
                "labels": issue.labels,
                "parent": issue.parent,
                "watchers": inner.watchers.get(&issue.key).cloned().unwrap_or_default(),
            })
        })
        .collect();
    Json(json!({"issues": issues}))
}
