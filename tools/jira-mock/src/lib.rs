//! An in-memory stand-in for the slice of Atlassian Cloud that `po-box-server` uses: the OAuth 2.0
//! (3LO) sign-in and the Jira Cloud REST API (v3) reached through it. For local development and for
//! that service's tests.
//!
//! # What it does
//!
//! - `GET /authorize` checks the parameters Atlassian requires (`audience`, `client_id`,
//!   `response_type=code`, `prompt=consent`, `redirect_uri`, `state`, a `scope` with
//!   `offline_access`) and answers with a redirect back to `redirect_uri` carrying a one-use
//!   `code` and the `state`, as if the person had approved the consent screen. Which Jira user
//!   approves is [`Mock::set_consent_user`] (the fixture's `consent_user`, else its first user);
//!   [`Mock::deny_consent`] makes it answer `error=access_denied` instead.
//! - `POST /oauth/token` (JSON) exchanges a code (`authorization_code`) or a refresh token
//!   (`refresh_token`) for an access token and a **rotating** refresh token: using a refresh
//!   token disables it, and using a disabled one is refused with `403 invalid_grant`, as the
//!   real service does. It insists on the client id and secret given to [`Mock::expect_client`].
//! - `GET /oauth/token/accessible-resources` lists the one site, whose `url` is this server's own
//!   origin (from the `Host` header).
//! - Under `/ex/jira/{cloudid}`, with `Authorization: Bearer <access token>`:
//!   `GET /rest/api/3/myself` answers the token's user (`accountId`, `displayName`,
//!   `emailAddress`);
//!   `GET /rest/api/3/search/jql` understands only the one query shape the server sends
//!   (`project = X`, `issuetype = Epic`, optionally `statusCategory != Done`, ordered by summary)
//!   and pages with `nextPageToken`; `POST /rest/api/3/issue` creates an issue **reported by the
//!   token's user** (a `reporter` in the request is ignored, so the server cannot make an issue
//!   look like someone else's) and refuses, with `400 {errorMessages, errors}`, an unknown project,
//!   an issue type the project lacks, an empty summary, a description that is not an Atlassian
//!   Document Format document, and a `parent` that is not an open epic of the same project.
//! - `GET /__mock/issues` lists what was created, for a person or an end-to-end test, and
//!   `POST /__mock/revoke` revokes every token issued so far, as a person removing the app from
//!   their Atlassian account would.
//!
//! [`Mock`] offers the same dataset editing, plus failure injection, to Rust tests.
//!
//! # What it is not
//!
//! It is not Atlassian: no consent screen (approval is automatic), no scopes enforced, no site
//! permissions, no workflows, no required custom fields, no rate limits, and its JQL is the one
//! shape above. Access-token expiry is not enforced either; a test makes the server refresh by
//! setting a short lifetime ([`Mock::set_token_lifetime_secs`]) and [`Mock::revoke_all`] makes
//! every token stop working. [`Mock::hide_project`] makes searches in one project answer 400, as
//! for a person who may not browse it. What it proves is the server's behaviour against the documented
//! request and response shapes, not that Atlassian accepts the app or the ticket. That needs one
//! run against the real site.

// Each handler holds the state's lock for the whole of its (tiny) body on purpose: one handler is
// one atomic step of the mocked service.
#![allow(clippy::significant_drop_tightening)]

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use url::Url;

const DEFAULT_PAGE_SIZE: usize = 50;
const MAX_PAGE_SIZE: usize = 100;
const FIRST_ISSUE_NUMBER: u64 = 100;
const EPIC_ISSUE_TYPE: &str = "Epic";
/// What every Jira custom field id starts with.
const CUSTOM_FIELD_PREFIX: &str = "customfield_";
const AUDIENCE: &str = "api.atlassian.com";
const OFFLINE_ACCESS: &str = "offline_access";
const DEFAULT_TOKEN_LIFETIME_SECS: u64 = 3600;
/// The one site's id; every `/ex/jira/{cloudid}` path must name it.
pub const CLOUD_ID: &str = "mock-cloud-id";
const SCOPES_GRANTED: &str = "read:jira-work write:jira-work read:me offline_access";

#[derive(Debug, Clone, Deserialize)]
pub struct User {
    pub account_id: String,
    pub display_name: String,
    pub email: String,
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
    /// The `account_id` of the user who approves the consent screen.
    consent_user: Option<String>,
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
    /// The custom fields (`customfield_10016`, …) the issue was created with, by field id. Jira
    /// takes any custom field that is on the project's screen; the mock takes any, and keeps its
    /// value, so a test can see what was written to which field.
    pub custom_fields: BTreeMap<String, Value>,
}

#[derive(Debug)]
struct Code {
    account_id: String,
    redirect_uri: String,
    used: bool,
}

#[derive(Debug)]
struct RefreshToken {
    account_id: String,
    used: bool,
}

#[derive(Debug)]
struct Inner {
    users: Vec<User>,
    projects: Vec<Project>,
    epics: Vec<Epic>,
    issues: Vec<Issue>,
    next_number: BTreeMap<String, u64>,
    client: Option<(String, String)>,
    consent_user: Option<String>,
    deny_consent: bool,
    codes: HashMap<String, Code>,
    /// Access tokens that work, by token, with the account they act as.
    access_tokens: HashMap<String, String>,
    refresh_tokens: HashMap<String, RefreshToken>,
    token_lifetime_secs: u64,
    counter: u64,
    refresh_grants: u32,
    fail_create_with: Option<u16>,
    /// Jira projects the signed-in person may not browse: a search in one answers 400, as Jira
    /// does for a project the person cannot see.
    hidden_projects: Vec<String>,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            users: Vec::new(),
            projects: Vec::new(),
            epics: Vec::new(),
            issues: Vec::new(),
            next_number: BTreeMap::new(),
            client: None,
            consent_user: None,
            deny_consent: false,
            codes: HashMap::new(),
            access_tokens: HashMap::new(),
            refresh_tokens: HashMap::new(),
            token_lifetime_secs: DEFAULT_TOKEN_LIFETIME_SECS,
            counter: 0,
            refresh_grants: 0,
            fail_create_with: None,
            hidden_projects: Vec::new(),
        }
    }
}

impl Inner {
    fn next_id(&mut self, prefix: &str) -> String {
        self.counter += 1;
        format!("{prefix}-{}", self.counter)
    }

    fn consenting_user(&self) -> Option<&User> {
        self.consent_user
            .as_deref()
            .and_then(|id| self.users.iter().find(|user| user.account_id == id))
            .or_else(|| self.users.first())
    }

    /// A new access token and rotating refresh token for an account.
    fn issue_tokens(&mut self, account_id: &str) -> Value {
        let access = self.next_id("at");
        let refresh = self.next_id("rt");
        self.access_tokens
            .insert(access.clone(), account_id.to_owned());
        self.refresh_tokens.insert(
            refresh.clone(),
            RefreshToken {
                account_id: account_id.to_owned(),
                used: false,
            },
        );
        json!({
            "access_token": access,
            "refresh_token": refresh,
            "expires_in": self.token_lifetime_secs,
            "scope": SCOPES_GRANTED,
            "token_type": "Bearer",
        })
    }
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

    /// Loads users, projects, epics and the consent user from a JSON fixture.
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
        if fixture.consent_user.is_some() {
            inner.consent_user = fixture.consent_user;
        }
        drop(inner);
        Ok(())
    }

    /// Demands this client id and secret on the authorize and token routes.
    pub fn expect_client(&self, client_id: &str, client_secret: &str) {
        self.lock().client = Some((client_id.to_owned(), client_secret.to_owned()));
    }

    /// The user who approves the consent screen from now on.
    pub fn set_consent_user(&self, account_id: &str) {
        self.lock().consent_user = Some(account_id.to_owned());
    }

    /// Makes the consent screen answer `access_denied` instead of approving.
    pub fn deny_consent(&self, deny: bool) {
        self.lock().deny_consent = deny;
    }

    /// The `expires_in` of tokens issued from now on.
    pub fn set_token_lifetime_secs(&self, seconds: u64) {
        self.lock().token_lifetime_secs = seconds;
    }

    /// Makes every access token and refresh token issued so far stop working, as when a person
    /// removes the app from their Atlassian account.
    pub fn revoke_all(&self) {
        let mut inner = self.lock();
        inner.access_tokens.clear();
        inner.refresh_tokens.clear();
    }

    /// How many `refresh_token` grants were served.
    #[must_use]
    pub fn refresh_grants(&self) -> u32 {
        self.lock().refresh_grants
    }

    /// From now on a search in the project `key` answers 400, as Jira does for a project the
    /// person may not browse. Other projects are unaffected.
    pub fn hide_project(&self, key: &str) {
        self.lock().hidden_projects.push(key.to_owned());
    }

    /// Makes every `POST /issue` answer this status until cleared with `None`.
    pub fn fail_create_with(&self, status: Option<u16>) {
        self.lock().fail_create_with = status;
    }

    /// The issues created so far, oldest first.
    #[must_use]
    pub fn issues(&self) -> Vec<Issue> {
        self.lock().issues.clone()
    }
}

/// The mock's router and a handle on its data.
pub fn app() -> (Router, Mock) {
    let mock = Mock::default();
    let jira = "/ex/jira/{cloud_id}/rest/api/3";
    let router = Router::new()
        .route("/authorize", get(authorize))
        .route("/oauth/token", post(token))
        .route(
            "/oauth/token/accessible-resources",
            get(accessible_resources),
        )
        .route(&format!("{jira}/myself"), get(myself))
        .route(&format!("{jira}/search/jql"), get(search_issues))
        .route(&format!("{jira}/issue"), post(create_issue))
        .route("/__mock/issues", get(list_issues))
        .route("/__mock/revoke", post(revoke))
        .with_state(mock.clone());
    (router, mock)
}

fn json_error(status: StatusCode, error: &str, description: &str) -> Response {
    (
        status,
        Json(json!({"error": error, "error_description": description})),
    )
        .into_response()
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

fn client_ok(inner: &Inner, id: Option<&str>, secret: Option<&str>) -> bool {
    inner
        .client
        .as_ref()
        .is_none_or(|(expected_id, expected_secret)| {
            id == Some(expected_id) && secret.is_none_or(|secret| secret == expected_secret)
        })
}

async fn authorize(
    State(mock): State<Mock>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let get = |name: &str| query.get(name).map(String::as_str);
    let mut inner = mock.lock();
    let required_ok = get("audience") == Some(AUDIENCE)
        && get("response_type") == Some("code")
        && get("prompt") == Some("consent")
        && get("state").is_some_and(|state| !state.is_empty())
        && get("scope").is_some_and(|scope| scope.split(' ').any(|s| s == OFFLINE_ACCESS));
    if !required_ok || !client_ok(&inner, get("client_id"), None) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "a required authorize parameter is missing or wrong",
        );
    }
    let (Some(redirect_uri), Some(state)) = (get("redirect_uri"), get("state")) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "redirect_uri and state",
        );
    };
    let Ok(mut back) = Url::parse(redirect_uri) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "redirect_uri is not a URL",
        );
    };

    if inner.deny_consent {
        back.query_pairs_mut()
            .append_pair("error", "access_denied")
            .append_pair("state", state);
        return Redirect::to(back.as_str()).into_response();
    }
    let Some(account_id) = inner.consenting_user().map(|user| user.account_id.clone()) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "the mock has no users",
        );
    };
    let code = inner.next_id("code");
    inner.codes.insert(
        code.clone(),
        Code {
            account_id,
            redirect_uri: redirect_uri.to_owned(),
            used: false,
        },
    );
    back.query_pairs_mut()
        .append_pair("code", &code)
        .append_pair("state", state);
    Redirect::to(back.as_str()).into_response()
}

async fn token(State(mock): State<Mock>, Json(body): Json<Value>) -> Response {
    let text = |name: &str| body[name].as_str();
    let mut inner = mock.lock();
    if !client_ok(&inner, text("client_id"), text("client_secret")) {
        return json_error(StatusCode::UNAUTHORIZED, "access_denied", "unknown client");
    }
    match text("grant_type") {
        Some("authorization_code") => {
            let Some(code) = text("code").and_then(|code| inner.codes.get_mut(code)) else {
                return json_error(StatusCode::BAD_REQUEST, "invalid_grant", "unknown code");
            };
            if code.used || Some(code.redirect_uri.as_str()) != text("redirect_uri") {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_grant",
                    "code used or redirect_uri differs",
                );
            }
            code.used = true;
            let account_id = code.account_id.clone();
            Json(inner.issue_tokens(&account_id)).into_response()
        }
        Some("refresh_token") => {
            let Some(refresh) =
                text("refresh_token").and_then(|rt| inner.refresh_tokens.get_mut(rt))
            else {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "invalid_grant",
                    "unknown refresh token",
                );
            };
            if refresh.used {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "invalid_grant",
                    "refresh token already used",
                );
            }
            // Rotating: this token is spent, and the answer carries its replacement.
            refresh.used = true;
            let account_id = refresh.account_id.clone();
            inner.refresh_grants += 1;
            Json(inner.issue_tokens(&account_id)).into_response()
        }
        _ => json_error(
            StatusCode::BAD_REQUEST,
            "unsupported_grant_type",
            "grant_type",
        ),
    }
}

/// The user a request's bearer token acts as, if the token works.
fn bearer_user(inner: &Inner, headers: &HeaderMap) -> Option<User> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))?;
    let account_id = inner.access_tokens.get(token)?;
    inner
        .users
        .iter()
        .find(|user| &user.account_id == account_id)
        .cloned()
}

fn unauthorized() -> Response {
    jira_error(
        StatusCode::UNAUTHORIZED,
        "Client must be authenticated to access this resource.",
    )
}

fn origin_of(headers: &HeaderMap) -> String {
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("localhost");
    format!("http://{host}")
}

async fn accessible_resources(State(mock): State<Mock>, headers: HeaderMap) -> Response {
    let user = bearer_user(&mock.lock(), &headers);
    if user.is_none() {
        return unauthorized();
    }
    Json(json!([{
        "id": CLOUD_ID,
        "name": "mock-site",
        "url": origin_of(&headers),
        "scopes": SCOPES_GRANTED.split(' ').collect::<Vec<_>>(),
        "avatarUrl": "",
    }]))
    .into_response()
}

/// `POST /__mock/revoke`: every access and refresh token issued so far stops working.
async fn revoke(State(mock): State<Mock>) -> StatusCode {
    mock.revoke_all();
    StatusCode::NO_CONTENT
}

async fn myself(State(mock): State<Mock>, headers: HeaderMap) -> Response {
    let user = bearer_user(&mock.lock(), &headers);
    user.map_or_else(unauthorized, |user| {
        Json(json!({
            "accountId": user.account_id,
            "displayName": user.display_name,
            "emailAddress": user.email,
        }))
        .into_response()
    })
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
    Path(cloud_id): Path<String>,
    headers: HeaderMap,
    Query(search): Query<IssueSearch>,
) -> Response {
    let user = bearer_user(&mock.lock(), &headers);
    if user.is_none() {
        return unauthorized();
    }
    if cloud_id != CLOUD_ID {
        return jira_error(StatusCode::NOT_FOUND, "No site with that cloud id.");
    }
    let Some(project) = jql_value(&search.jql, "project", "=") else {
        return jira_error(
            StatusCode::BAD_REQUEST,
            "The mock needs `project = X` in the JQL.",
        );
    };
    if mock.lock().hidden_projects.contains(&project) {
        return jira_error(
            StatusCode::BAD_REQUEST,
            &format!("The value '{project}' does not exist for the field 'project'."),
        );
    }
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
    Path(cloud_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let mut inner = mock.lock();
    let Some(reporter) = bearer_user(&inner, &headers) else {
        return unauthorized();
    };
    if cloud_id != CLOUD_ID {
        return jira_error(StatusCode::NOT_FOUND, "No site with that cloud id.");
    }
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
    let labels: Vec<String> = fields["labels"]
        .as_array()
        .map(|labels| {
            labels
                .iter()
                .filter_map(|label| label.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let custom_fields: BTreeMap<String, Value> = fields
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, _)| name.starts_with(CUSTOM_FIELD_PREFIX))
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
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
        reporter_account_id: reporter.account_id,
        labels,
        parent,
        custom_fields,
    });
    (
        StatusCode::CREATED,
        Json(json!({"id": id.to_string(), "key": key, "self": format!("/rest/api/3/issue/{id}")})),
    )
        .into_response()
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
                "custom_fields": issue.custom_fields,
            })
        })
        .collect();
    Json(json!({"issues": issues}))
}
