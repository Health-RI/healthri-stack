//! The slice of the Jira Cloud REST API (v3) this server uses: finding the account of the
//! Product Owner, listing a project's open epics, and creating an issue.
//!
//! The server authenticates as one service account (Basic auth, email and API token), but a
//! ticket is created with the Product Owner as its *reporter*, so Jira shows their name and
//! avatar. Which Jira account is theirs is found by their Keycloak email address; if no active
//! account matches, creation is refused rather than falling back to the service account.

use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};
use url::Url;

use crate::config::{JiraConfig, Secret};

const USER_SEARCH_PATH: &str = "rest/api/3/user/search";
const ISSUE_SEARCH_PATH: &str = "rest/api/3/search/jql";
const ISSUE_PATH: &str = "rest/api/3/issue";
const BROWSE_PATH: &str = "browse";
/// Jira's own page size cap for the search endpoint.
const EPIC_PAGE_SIZE: &str = "100";
/// A project with more open epics than this is not one a person can pick from anyway.
const MAX_EPIC_PAGES: usize = 20;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, thiserror::Error)]
pub enum JiraError {
    #[error("the request to Jira failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("Jira answered with status {0}")]
    Status(u16),
    /// A `400` with Jira's own explanation, which names the field and is safe to show.
    #[error("{0}")]
    Rejected(String),
    #[error("Jira's answer was not in the expected shape")]
    Malformed,
}

/// A Jira account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    pub account_id: String,
    pub display_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Epic {
    pub key: String,
    pub summary: String,
}

/// What `create_issue` needs; the caller has already validated all of it.
#[derive(Debug)]
pub struct NewIssue<'a> {
    pub project_key: &'a str,
    pub issue_type: &'a str,
    pub summary: &'a str,
    /// An Atlassian Document Format document.
    pub description: Value,
    pub reporter_account_id: &'a str,
    pub epic_key: &'a str,
    pub labels: &'a [&'a str],
}

#[derive(Debug, Deserialize)]
struct UserHit {
    #[serde(rename = "accountId")]
    account_id: String,
    #[serde(rename = "displayName")]
    display_name: String,
    #[serde(rename = "emailAddress")]
    email_address: Option<String>,
    #[serde(default)]
    active: bool,
}

#[derive(Debug, Deserialize)]
struct SearchPage {
    #[serde(default)]
    issues: Vec<SearchIssue>,
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SearchIssue {
    key: String,
    fields: SearchFields,
}

#[derive(Debug, Deserialize)]
struct SearchFields {
    #[serde(default)]
    summary: String,
}

#[derive(Debug, Deserialize)]
struct Created {
    key: String,
}

#[derive(Debug, Deserialize, Default)]
struct JiraErrorBody {
    #[serde(default, rename = "errorMessages")]
    error_messages: Vec<String>,
    #[serde(default)]
    errors: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone)]
pub struct JiraClient {
    http: reqwest::Client,
    base: Url,
    user_email: String,
    api_token: Secret,
}

impl JiraClient {
    /// # Errors
    ///
    /// When the HTTP client cannot be built.
    pub fn new(config: &JiraConfig) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .build()?,
            base: config.base_url.clone(),
            user_email: config.user_email.clone(),
            api_token: config.api_token.clone(),
        })
    }

    fn url(&self, path: &str) -> Result<Url, JiraError> {
        self.base.join(path).map_err(|_| JiraError::Malformed)
    }

    fn authorized(&self, request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        // reqwest marks the Authorization header sensitive, so it is never printed.
        request.basic_auth(&self.user_email, Some(self.api_token.expose()))
    }

    /// Where a person opens a ticket.
    #[must_use]
    pub fn browse_url(&self, issue_key: &str) -> String {
        self.base
            .join(&format!("{BROWSE_PATH}/{issue_key}"))
            .map_or_else(|_| self.base.to_string(), |url| url.to_string())
    }

    /// The active Jira account whose email is exactly `email`, if there is one.
    ///
    /// # Errors
    ///
    /// [`JiraError`] when Jira cannot be asked or answers oddly.
    pub async fn find_account(&self, email: &str) -> Result<Option<Account>, JiraError> {
        let response = self
            .authorized(self.http.get(self.url(USER_SEARCH_PATH)?))
            .query(&[("query", email)])
            .send()
            .await?;
        let hits: Vec<UserHit> = read_json(response).await?;
        Ok(hits
            .into_iter()
            .filter(|hit| hit.active)
            .find(|hit| {
                hit.email_address
                    .as_deref()
                    .is_some_and(|found| found.eq_ignore_ascii_case(email))
            })
            .map(|hit| Account {
                account_id: hit.account_id,
                display_name: hit.display_name,
            }))
    }

    /// Every open epic of a project, ordered by summary.
    ///
    /// # Errors
    ///
    /// [`JiraError`] when Jira cannot be asked or answers oddly.
    pub async fn open_epics(&self, project_key: &str) -> Result<Vec<Epic>, JiraError> {
        let jql = format!(
            "project = \"{project_key}\" AND issuetype = Epic AND statusCategory != Done ORDER BY summary ASC"
        );
        let mut epics = Vec::new();
        let mut token: Option<String> = None;
        for _ in 0..MAX_EPIC_PAGES {
            let mut query = vec![
                ("jql", jql.as_str()),
                ("fields", "summary"),
                ("maxResults", EPIC_PAGE_SIZE),
            ];
            if let Some(token) = token.as_deref() {
                query.push(("nextPageToken", token));
            }
            let response = self
                .authorized(self.http.get(self.url(ISSUE_SEARCH_PATH)?))
                .query(&query)
                .send()
                .await?;
            let page: SearchPage = read_json(response).await?;
            epics.extend(page.issues.into_iter().map(|issue| Epic {
                key: issue.key,
                summary: issue.fields.summary,
            }));
            token = page.next_page_token;
            if token.is_none() {
                break;
            }
        }
        Ok(epics)
    }

    /// Creates an issue and returns its key.
    ///
    /// # Errors
    ///
    /// [`JiraError::Rejected`] when Jira refuses the ticket, other [`JiraError`]s when Jira
    /// cannot be reached.
    pub async fn create_issue(&self, issue: &NewIssue<'_>) -> Result<String, JiraError> {
        let body = json!({"fields": {
            "project": {"key": issue.project_key},
            "issuetype": {"name": issue.issue_type},
            "summary": issue.summary,
            "description": issue.description,
            "reporter": {"accountId": issue.reporter_account_id},
            "parent": {"key": issue.epic_key},
            "labels": issue.labels,
        }});
        let response = self
            .authorized(self.http.post(self.url(ISSUE_PATH)?))
            .json(&body)
            .send()
            .await?;
        let created: Created = read_json(response).await?;
        Ok(created.key)
    }
}

/// Reads a successful JSON answer, or turns a failure into the right [`JiraError`].
async fn read_json<T: serde::de::DeserializeOwned>(
    response: reqwest::Response,
) -> Result<T, JiraError> {
    let status = response.status();
    if status.is_success() {
        return response.json().await.map_err(|_| JiraError::Malformed);
    }
    if status == reqwest::StatusCode::BAD_REQUEST {
        let body: JiraErrorBody = response.json().await.unwrap_or_default();
        let mut messages = body.error_messages;
        messages.extend(
            body.errors
                .into_iter()
                .map(|(field, text)| format!("{field}: {text}")),
        );
        if !messages.is_empty() {
            return Err(JiraError::Rejected(messages.join("; ")));
        }
    }
    Err(JiraError::Status(status.as_u16()))
}
