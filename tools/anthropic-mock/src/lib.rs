//! An in-memory stand-in for the one Anthropic call `po-box-server` makes, for local development
//! and for that service's tests: `POST /v1/messages`.
//!
//! # What it does
//!
//! Insists on the `x-api-key` and `anthropic-version` headers and a JSON body with a `model`, a
//! `max_tokens` and `messages`, and answers `200` in the Messages API's shape (`content` with one
//! `text` block, `stop_reason`, `usage`). Which text it answers with:
//!
//! 1. the next reply a test queued ([`Mock::queue`]), which can also be an error status, a
//!    refusal or a reply cut off at `max_tokens`; otherwise
//! 2. for a request whose `output_config.format.schema` has a `tickets` property (a chat turn): a
//!    canned draft whose type follows a keyword in what the person wrote (`bug`, `spike`,
//!    `story`, else a task), the text before the server's `---` context marker. Words with
//!    `unclear` in them get no draft but two clarifying questions with answers to pick from, as the
//!    assistant asks about a request too vague to draft; or
//! 3. for a schema with an `epic_key` property (an epic suggestion): the first epic key listed in
//!    the prompt as `- KEY-1: summary`, or an empty key when none is listed.
//!
//! Every request is recorded ([`Mock::requests`]), so a test can check the model, the effort, the
//! prompt and that the API key arrived as a header and nowhere else. The control route `GET
//! /__mock/requests` shows the same, minus message text, to a person.
//!
//! # What it is not
//!
//! It is not Claude: the canned drafts are fixed text, so it proves how the server builds a
//! request and handles an answer, not how good a real answer is. It also does not check the
//! request against the real API's rules (model names, schema limits, version header values), so
//! one run against the real API is still needed.

use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};

/// Where the server's per-turn context starts; the person's own words come before it.
const CONTEXT_MARKER: &str = "\n\n---\nContext for this turn";
const API_KEY_HEADER: &str = "x-api-key";
const VERSION_HEADER: &str = "anthropic-version";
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

/// A request the mock received.
#[derive(Debug, Clone)]
pub struct Recorded {
    pub headers: BTreeMap<String, String>,
    pub body: Value,
}

#[derive(Debug, Default)]
struct Inner {
    expected_api_key: Option<String>,
    queue: VecDeque<Reply>,
    requests: Vec<Recorded>,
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

    /// Every request received so far, oldest first.
    #[must_use]
    pub fn requests(&self) -> Vec<Recorded> {
        self.lock().requests.clone()
    }
}

/// The mock's router and a handle on its state.
pub fn app() -> (Router, Mock) {
    let mock = Mock::default();
    let router = Router::new()
        .route("/v1/messages", post(messages))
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
    let version = headers.get(VERSION_HEADER).is_some();
    let queued = {
        let mut inner = mock.lock();
        inner.requests.push(Recorded {
            headers: headers
                .iter()
                .filter(|(name, _)| name.as_str() != API_KEY_HEADER)
                .filter_map(|(name, value)| {
                    Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned()))
                })
                .chain(std::iter::once((
                    API_KEY_HEADER.to_owned(),
                    sent_key.clone(),
                )))
                .collect(),
            body: body.clone(),
        });
        let wrong_key = inner
            .expected_api_key
            .as_deref()
            .is_some_and(|expected| expected != sent_key);
        if sent_key.is_empty() || wrong_key {
            return error_response(401, "authentication_error", "invalid x-api-key");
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
        let answer = if own_words.to_lowercase().contains("unclear") {
            canned_clarifying_questions()
        } else {
            canned_chat_reply(own_words)
        };
        return text_response(model, &answer.to_string(), "end_turn");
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

/// No draft yet, only questions: what the assistant answers a request too vague to draft.
fn canned_clarifying_questions() -> Value {
    json!({
        "reply": "Before I draft this, I need to know what the work is.",
        "tickets": [],
        "remove": [],
        "questions": [
            {
                "question": "Which part of the product does this change?",
                "options": ["The command-line tool", "The web form", "The mapping rules"],
                "multi_select": false,
            },
            {
                "question": "Which formats must it support?",
                "options": ["Turtle", "JSON-LD", "RDF/XML"],
                "multi_select": true,
            },
        ],
    })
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
        "remove": [], "questions": [],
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
