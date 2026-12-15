//! The slice of the Jira Cloud REST API (v3) this server uses, called with a Product Owner's own
//! OAuth token: listing a project's open epics and creating an issue.
//!
//! Calls go through `api.atlassian.com/ex/jira/{cloudid}`, the only address an OAuth token works
//! on. Because the token is the person's, an issue they create has them as its reporter without
//! this code naming a reporter, and the epics they can pick from are the ones they may see.

use std::time::Duration;

use atlassian_oauth::{AtlassianConfig, Session};
use serde::Deserialize;
use serde_json::{Value, json};
use url::Url;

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

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Epic {
    /// The key of the Jira project the epic belongs to, which is where a ticket under it is made.
    pub project_key: String,
    pub key: String,
    pub summary: String,
}

/// Story points to write, and the Jira custom field they go in. The field's id differs per Jira
/// site, so the caller gets it from configuration.
#[derive(Debug, Clone, Copy)]
pub struct StoryPointsField<'a> {
    pub field_id: &'a str,
    pub points: u32,
}

/// What `create_issue` needs; the caller has already validated all of it.
#[derive(Debug)]
pub struct NewIssue<'a> {
    pub project_key: &'a str,
    pub issue_type: &'a str,
    pub summary: &'a str,
    /// An Atlassian Document Format document.
    pub description: Value,
    pub epic_key: &'a str,
    pub labels: &'a [&'a str],
    /// Set for a story that has points, and for nothing else.
    pub story_points: Option<StoryPointsField<'a>>,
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
    api_base: Url,
    site_url: Url,
}

impl JiraClient {
    /// # Errors
    ///
    /// When the HTTP client cannot be built.
    pub fn new(config: &AtlassianConfig) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .build()?,
            api_base: config.api_base_url.clone(),
            site_url: config.site_url.clone(),
        })
    }

    fn url(&self, session: &Session, path: &str) -> Result<Url, JiraError> {
        self.api_base
            .join(&format!("ex/jira/{}/{path}", session.cloud_id))
            .map_err(|_| JiraError::Malformed)
    }

    fn authorized(session: &Session, request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        // reqwest marks the Authorization header sensitive, so it is never printed.
        request.bearer_auth(session.access.expose())
    }

    /// Where a person opens a ticket.
    #[must_use]
    pub fn browse_url(&self, issue_key: &str) -> String {
        self.site_url
            .join(&format!("{BROWSE_PATH}/{issue_key}"))
            .map_or_else(|_| self.site_url.to_string(), |url| url.to_string())
    }

    /// Every open epic of a project, ordered by summary.
    ///
    /// # Errors
    ///
    /// [`JiraError`] when Jira cannot be asked or answers oddly.
    pub async fn open_epics(
        &self,
        session: &Session,
        project_key: &str,
    ) -> Result<Vec<Epic>, JiraError> {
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
            let response = Self::authorized(
                session,
                self.http.get(self.url(session, ISSUE_SEARCH_PATH)?),
            )
            .query(&query)
            .send()
            .await?;
            let page: SearchPage = read_json(response).await?;
            epics.extend(page.issues.into_iter().map(|issue| Epic {
                project_key: project_key.to_owned(),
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
    pub async fn create_issue(
        &self,
        session: &Session,
        issue: &NewIssue<'_>,
    ) -> Result<String, JiraError> {
        let mut body = json!({"fields": {
            "project": {"key": issue.project_key},
            "issuetype": {"name": issue.issue_type},
            "summary": issue.summary,
            "description": issue.description,
            "parent": {"key": issue.epic_key},
            "labels": issue.labels,
        }});
        if let Some(story_points) = issue.story_points {
            // Jira's story-points field is a number.
            body["fields"][story_points.field_id] = json!(story_points.points);
        }
        let response = Self::authorized(session, self.http.post(self.url(session, ISSUE_PATH)?))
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
