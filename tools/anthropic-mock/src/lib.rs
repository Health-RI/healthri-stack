//! An in-memory stand-in for the Anthropic calls `po-box-server` makes, for local development and
//! for that service's tests: `POST /v1/messages`, and `POST /v1/oauth/token`, the token exchange
//! of workload identity federation.
//!
//! # What it does
//!
//! `/v1/messages` insists on a credential, either an `x-api-key` or an `Authorization: Bearer`
//! token that the mock itself issued (and has not revoked), on the `anthropic-version` header and
//! on a JSON body with a `model`, a `max_tokens` and `messages`, and answers `200` in the Messages
//! API's shape (`content` with one `text` block, `stop_reason`, `usage`). Which text it answers
//! with:
//!
//! 1. the next reply a test queued ([`Mock::queue`]), which can also be an error status, a
//!    refusal or a reply cut off at `max_tokens`; otherwise
//! 2. for a request whose `output_config.format.schema` has a `tickets` property (a chat turn): a
//!    canned draft whose type follows a keyword in what the person wrote (`bug`, `spike`,
//!    `story`, else a task), the text before the server's `---` context marker; or
//! 3. for a schema with an `epic_key` property (an epic suggestion): the first epic key listed in
//!    the prompt as `- KEY-1: summary`, or an empty key when none is listed.
//!
//! `/v1/oauth/token` takes the JSON body of the RFC 7523 JWT-bearer exchange (`grant_type`,
//! `assertion`, `federation_rule_id`, `organization_id`, `workspace_id`), answers with a bearer
//! token (`sk-ant-oat01-mock-N`) that lives `expires_in` seconds ([`Mock::set_token_lifetime`]),
//! and can be told to demand a particular rule, organization and workspace
//! ([`Mock::expect_federation`]), to fail ([`Mock::queue_exchange`]) or to revoke what it issued
//! ([`Mock::revoke_issued_tokens`]). Like the real endpoint, a refused exchange is an opaque `401`.
//!
//! Every request is recorded ([`Mock::requests`], [`Mock::exchanges`]), so a test can check the
//! model, the effort, the prompt and that the credential arrived as a header and nowhere else. The
//! control route `GET /__mock/requests` shows the messages, minus their text, to a person.
//!
//! # What it is not
//!
//! It is not Claude: the canned drafts are fixed text, so it proves how the server builds a
//! request and handles an answer, not how good a real answer is. It also does not check the
//! request against the real API's rules (model names, schema limits, version header values), and
//! it trusts the `assertion` it is given without verifying a signature, so what a real federation
//! rule accepts is only proved by one run against the real API.

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header::AUTHORIZATION};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};

/// Where the server's per-turn context starts; the person's own words come before it.
const CONTEXT_MARKER: &str = "\n\n---\nContext for this turn";
const API_KEY_HEADER: &str = "x-api-key";
const VERSION_HEADER: &str = "anthropic-version";
const BEARER_PREFIX: &str = "Bearer ";
const JWT_BEARER_GRANT: &str = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const ISSUED_TOKEN_PREFIX: &str = "sk-ant-oat01-mock-";
const DEFAULT_TOKEN_LIFETIME_SECONDS: u64 = 3_600;
const MOCK_SCOPE: &str = "workspace:inference";
const MOCK_INPUT_TOKENS: u64 = 1_200;
const MOCK_OUTPUT_TOKENS: u64 = 300;

/// What to answer a request with.
#[derive(Debug, Clone)]
pub enum Reply {
    /// A `200` whose single text block is this text.
    Text(String),
    /// A `200` that ends with `stop_reason: "refusal"`.
    Refusal,
    /// A `200` whose text stops mid-way, with `stop_reason: "max_tokens"`.
    Truncated(String),
    /// An error status with an Anthropic-style error body.
    Status(u16),
}

/// What to answer a token exchange with instead of a token.
#[derive(Debug, Clone)]
pub enum ExchangeReply {
    /// An error status with an Anthropic-style error body.
    Status(u16),
    /// A `200` with exactly this JSON, for an answer that is not a usable token.
    Raw(Value),
}

/// The rule, organization and workspace a token exchange must name.
#[derive(Debug, Clone)]
struct ExpectedFederation {
    rule: String,
    organization: String,
    workspace: String,
}

/// A request the mock received.
#[derive(Debug, Clone)]
pub struct Recorded {
    pub headers: BTreeMap<String, String>,
    pub body: Value,
}

#[derive(Debug)]
struct Inner {
    expected_api_key: Option<String>,
    queue: VecDeque<Reply>,
    requests: Vec<Recorded>,
    expected_federation: Option<ExpectedFederation>,
    exchange_queue: VecDeque<ExchangeReply>,
    exchanges: Vec<Value>,
    issued: Vec<String>,
    revoked: HashSet<String>,
    token_lifetime_seconds: u64,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            expected_api_key: None,
            queue: VecDeque::new(),
            requests: Vec::new(),
            expected_federation: None,
            exchange_queue: VecDeque::new(),
            exchanges: Vec::new(),
            issued: Vec::new(),
            revoked: HashSet::new(),
            token_lifetime_seconds: DEFAULT_TOKEN_LIFETIME_SECONDS,
        }
    }
}

/// A handle on the mock's state, for Rust tests.
#[derive(Debug, Clone, Default)]
pub struct Mock(Arc<Mutex<Inner>>);

impl Mock {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Demands exactly this `x-api-key` on every request.
    pub fn expect_api_key(&self, key: &str) {
        self.lock().expected_api_key = Some(key.to_owned());
    }

    /// Answers the next request with this reply instead of a canned one.
    pub fn queue(&self, reply: Reply) {
        self.lock().queue.push_back(reply);
    }

    /// Every message request received so far, oldest first.
    #[must_use]
    pub fn requests(&self) -> Vec<Recorded> {
        self.lock().requests.clone()
    }

    /// Demands that every token exchange names exactly this rule, organization and workspace.
    pub fn expect_federation(&self, rule_id: &str, organization_id: &str, workspace_id: &str) {
        self.lock().expected_federation = Some(ExpectedFederation {
            rule: rule_id.to_owned(),
            organization: organization_id.to_owned(),
            workspace: workspace_id.to_owned(),
        });
    }

    /// How long the tokens issued from now on live, as the exchange's `expires_in`.
    pub fn set_token_lifetime(&self, seconds: u64) {
        self.lock().token_lifetime_seconds = seconds;
    }

    /// Answers the next token exchange with this instead of a token.
    pub fn queue_exchange(&self, reply: ExchangeReply) {
        self.lock().exchange_queue.push_back(reply);
    }

    /// Every token exchange body received so far, oldest first.
    #[must_use]
    pub fn exchanges(&self) -> Vec<Value> {
        self.lock().exchanges.clone()
    }

    /// Makes every token issued so far be refused with a `401`, as if revoked in the Console.
    pub fn revoke_issued_tokens(&self) {
        let mut inner = self.lock();
        let issued = inner.issued.clone();
        inner.revoked.extend(issued);
    }
}

/// The mock's router and a handle on its state.
pub fn app() -> (Router, Mock) {
    let mock = Mock::default();
    let router = Router::new()
        .route("/v1/messages", post(messages))
        .route("/v1/oauth/token", post(exchange))
        .route("/__mock/requests", get(list_requests))
        .with_state(mock.clone());
    (router, mock)
}

fn error_response(status: u16, kind: &str, message: &str) -> Response {
    (
        StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        Json(json!({"type": "error", "error": {"type": kind, "message": message}})),
    )
        .into_response()
}

fn text_response(model: &Value, text: &str, stop_reason: &str) -> Response {
    Json(json!({
        "id": "msg_mock",
        "type": "message",
        "role": "assistant",
        "model": model,
        "content": [{"type": "text", "text": text}],
        "stop_reason": stop_reason,
        "usage": {
            "input_tokens": MOCK_INPUT_TOKENS,
            "output_tokens": MOCK_OUTPUT_TOKENS,
            "cache_creation_input_tokens": 0,
            "cache_read_input_tokens": 0,
        },
    }))
    .into_response()
}

/// The text of the last user message in a request body.
fn last_user_text(body: &Value) -> String {
    body["messages"]
        .as_array()
        .and_then(|messages| messages.iter().rev().find(|m| m["role"] == "user"))
        .and_then(|message| message["content"].as_str())
        .unwrap_or_default()
        .to_owned()
}

fn schema_has(body: &Value, property: &str) -> bool {
    body["output_config"]["format"]["schema"]["properties"]
        .get(property)
        .is_some()
}

async fn messages(
    State(mock): State<Mock>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let sent_key = headers
        .get(API_KEY_HEADER)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let bearer = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix(BEARER_PREFIX))
        .map(str::to_owned);
    let version = headers.get(VERSION_HEADER).is_some();
    let queued = {
        let mut inner = mock.lock();
        inner.requests.push(Recorded {
            headers: headers
                .iter()
                .filter_map(|(name, value)| {
                    Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned()))
                })
                .collect(),
            body: body.clone(),
        });
        let authorized = bearer.as_ref().map_or_else(
            || {
                !sent_key.is_empty()
                    && inner
                        .expected_api_key
                        .as_deref()
                        .is_none_or(|expected| expected == sent_key)
            },
            |token| inner.issued.contains(token) && !inner.revoked.contains(token),
        );
        if !authorized {
            return error_response(401, "authentication_error", "invalid credentials");
        }
        inner.queue.pop_front()
    };
    if !version {
        return error_response(
            400,
            "invalid_request_error",
            "anthropic-version header is required",
        );
    }
    if body["model"].as_str().is_none_or(str::is_empty)
        || !body["max_tokens"].is_u64()
        || !body["messages"].is_array()
    {
        return error_response(
            400,
            "invalid_request_error",
            "model, max_tokens and messages are required",
        );
    }
    let model = &body["model"];

    if let Some(reply) = queued {
        return match reply {
            Reply::Text(text) => text_response(model, &text, "end_turn"),
            Reply::Truncated(text) => text_response(model, &text, "max_tokens"),
            Reply::Refusal => text_response(model, "I can't help with that.", "refusal"),
            Reply::Status(status) => error_response(status, "api_error", "injected failure"),
        };
    }

    let text = last_user_text(&body);
    if schema_has(&body, "tickets") {
        let own_words = text.split(CONTEXT_MARKER).next().unwrap_or_default();
        return text_response(model, &canned_chat_reply(own_words).to_string(), "end_turn");
    }
    if schema_has(&body, "epic_key") {
        return text_response(
            model,
            &json!({"epic_key": first_listed_epic(&text)}).to_string(),
            "end_turn",
        );
    }
    error_response(
        400,
        "invalid_request_error",
        "the mock only answers chat and epic requests",
    )
}

/// The token exchange of workload identity federation.
async fn exchange(State(mock): State<Mock>, Json(body): Json<Value>) -> Response {
    let mut inner = mock.lock();
    inner.exchanges.push(body.clone());
    if let Some(reply) = inner.exchange_queue.pop_front() {
        return match reply {
            ExchangeReply::Status(status) => {
                error_response(status, "authentication_error", "Authentication failed")
            }
            ExchangeReply::Raw(value) => Json(value).into_response(),
        };
    }
    let text = |field: &str| body[field].as_str().filter(|value| !value.is_empty());
    if body["grant_type"] != JWT_BEARER_GRANT {
        return error_response(400, "invalid_request_error", "unsupported grant_type");
    }
    let (Some(_assertion), Some(rule_id), Some(organization_id)) = (
        text("assertion"),
        text("federation_rule_id"),
        text("organization_id"),
    ) else {
        return error_response(
            400,
            "invalid_request_error",
            "assertion, federation_rule_id and organization_id are required",
        );
    };
    let wrong_rule = inner.expected_federation.as_ref().is_some_and(|expected| {
        expected.rule != rule_id
            || expected.organization != organization_id
            || Some(expected.workspace.as_str()) != text("workspace_id")
    });
    if wrong_rule {
        // The real endpoint is as unhelpful: the cause is only in the Console's history.
        return error_response(401, "authentication_error", "Authentication failed");
    }
    let token = format!("{ISSUED_TOKEN_PREFIX}{}", inner.issued.len() + 1);
    inner.issued.push(token.clone());
    let expires_in = inner.token_lifetime_seconds;
    drop(inner);
    Json(json!({
        "access_token": token,
        "token_type": "Bearer",
        "expires_in": expires_in,
        "scope": MOCK_SCOPE,
    }))
    .into_response()
}

/// The first `- KEY-1: summary` line's key, or an empty string.
fn first_listed_epic(prompt: &str) -> String {
    prompt
        .lines()
        .filter_map(|line| line.strip_prefix("- "))
        .filter_map(|rest| rest.split_once(':'))
        .map(|(key, _)| key.trim())
        .find(|key| {
            key.split_once('-').is_some_and(|(project, number)| {
                !project.is_empty()
                    && project
                        .chars()
                        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
                    && !number.is_empty()
                    && number.chars().all(|c| c.is_ascii_digit())
            })
        })
        .unwrap_or_default()
        .to_owned()
}

fn field(key: &str, text: &str, items: &[&str]) -> Value {
    json!({"key": key, "text": text, "items": items})
}

fn canned_chat_reply(own_words: &str) -> Value {
    let lower = own_words.to_lowercase();
    let title: String = own_words
        .split_whitespace()
        .take(8)
        .collect::<Vec<_>>()
        .join(" ");
    let (ticket_type, fields, reply) = if lower.contains("bug") || lower.contains("wrong") {
        (
            "bug",
            vec![
                field(
                    "context",
                    "The catalogue shows a different dataset count than the front-end.",
                    &[],
                ),
                field(
                    "reproduction_steps",
                    "",
                    &[
                        "Open the catalogue",
                        "Note the dataset count",
                        "Compare it with the front-end",
                    ],
                ),
                field("expected", "Both show the same count.", &[]),
                field("actual", "TBC: the two counts that are shown.", &[]),
                field("possible_solution", "", &[]),
                field("impact", "Users see conflicting counts.", &[]),
                field("environment", "", &[]),
            ],
            "I drafted a bug. Which two counts do you see, and in which environment?",
        )
    } else if lower.contains("spike") || lower.contains("investigate") {
        (
            "spike",
            vec![
                field(
                    "context",
                    "We need to know whether to change provider before planning the migration.",
                    &[],
                ),
                field("question", "Which provider fits, and at what cost?", &[]),
                field(
                    "expected_output",
                    "A document that compares the top 3 providers against the requirements.",
                    &[],
                ),
                field("dependencies", "", &["N/A"]),
                field("out_of_scope", "", &["Choosing or buying a provider"]),
                field("timebox", "3 days", &[]),
            ],
            "I drafted a spike with a proposed timebox of 3 days.",
        )
    } else if lower.contains("story") || lower.contains("as a ") {
        (
            "story",
            vec![
                field(
                    "story",
                    "As a data steward, I want to see my draft records, so that I know what to finish.",
                    &[],
                ),
                field("context", "Stewards lose track of unfinished records.", &[]),
                field(
                    "acceptance_criteria",
                    "",
                    &[
                        "Given a steward with draft records, when they open Your records, then each draft is listed with a Draft label",
                    ],
                ),
                field("dependencies", "", &["N/A"]),
                field("out_of_scope", "", &["Bulk publishing"]),
            ],
            "I drafted a user story.",
        )
    } else {
        (
            "task",
            vec![
                field(
                    "context",
                    "The work needs to be done before the next release.",
                    &[],
                ),
                field(
                    "todo",
                    "",
                    &["Agree the approach", "Do the work", "Confirm with the team"],
                ),
                field("dependencies", "", &["N/A"]),
                field("out_of_scope", "", &["Anything beyond the agreed approach"]),
            ],
            "I drafted a task.",
        )
    };
    json!({
        "reply": reply,
        "tickets": [{"id": "new", "ticket_type": ticket_type, "title": title, "fields": fields}],
        "remove": [],
    })
}

async fn list_requests(State(mock): State<Mock>) -> Json<Value> {
    let summary: Vec<Value> = mock
        .requests()
        .iter()
        .map(|request| {
            json!({
                "model": request.body["model"],
                "max_tokens": request.body["max_tokens"],
                "effort": request.body["output_config"]["effort"],
                "messages": request.body["messages"].as_array().map_or(0, Vec::len),
            })
        })
        .collect();
    Json(json!({"requests": summary}))
}
