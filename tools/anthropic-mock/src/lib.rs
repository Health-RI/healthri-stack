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
//! 2. for a request whose `output_config.format.schema` has a `tickets` property (a chat turn), an
//!    answer scripted by what the person wrote (the text before the server's `---` context
//!    marker), in English or Dutch, so a review can walk every path of the screens:
//!    - the client's answers to clarifying questions (a message that starts with its answers
//!      heading) fill in only what each question was about: the environment answer goes into the
//!      newest bug's `environment` field; answers to the questions about a vague request become
//!      one new draft;
//!    - words with `unclear` (`onduidelijk`, `vaag`) get no draft but two clarifying questions
//!      with answers to pick from, as the assistant asks about a request too vague to draft;
//!    - a pasted list (two or more numbered or bulleted lines, a line ending in `?` not counted)
//!      gets one draft per item;
//!    - with drafts already there, `remove` (`verwijder`, `delete`, `weg met`) removes the newest
//!      draft, or the newest of a type the words name ("verwijder de bug");
//!    - otherwise, with drafts already there and no ticket type named (`task`/`taak` counts as
//!      one), a follow-up: the newest draft's `TBC` fields are filled in with the words (or "Not
//!      needed." for `not needed`, `niet nodig`, `maakt niet uit`);
//!    - otherwise one new draft whose type follows a keyword (see [`BUG_WORDS`],
//!      [`SPIKE_WORDS`], [`STORY_WORDS`]; a bug keyword wins over a spike one, a spike one over a
//!      story one), else a task.
//!
//!    Only the newest draft (of a type) is ever filled in or removed, so a review that needs
//!    several drafts names a type in each message. A bug draft comes with a question about the
//!    environment, so a draft and questions show together; or
//! 3. for a schema with an `epic_key` property (an epic suggestion): the first epic key listed in
//!    the prompt as `- KEY-1: summary`, or an empty key when none is listed.
//!
//! Every request is recorded ([`Mock::requests`]), so a test can check the model, the effort, the
//! prompt and that the API key arrived as a header and nowhere else. The control route `GET
//! /__mock/requests` shows the same, minus message text, to a person. Two more control routes let
//! a person do what a test does with [`Mock::queue`]: `POST /__mock/queue` with `{"status": 529}`
//! (an error status, 400 to 599), `{"refusal": true}` or `{"truncated": true}` makes the next
//! answer fail that way, and `POST /__mock/latency` with `{"ms": 8000}` (at most
//! [`MAX_LATENCY_MS`]) makes every answer wait, as the real model does. `POST /__mock/reset` undoes
//! both: no wait, nothing queued. A review leaves the mock running for the e2e suite, which reuses
//! it, so it ends with a reset.
//!
//! # What it is not
//!
//! It is not Claude: the canned drafts are fixed text, so it proves how the server builds a
//! request and handles an answer, not how good a real answer is. It also does not check the
//! request against the real API's rules (model names, schema limits, version header values), so
//! one run against the real API is still needed.

use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};

/// Where the server's per-turn context starts; the person's own words come before it.
const CONTEXT_MARKER: &str = "\n\n---\nContext for this turn";
/// What precedes the drafts' JSON in that context.
const DRAFTS_LABEL: &str = "Current drafts (JSON, empty when there are none):";
/// What a draft field holds while something in it is still unknown.
const UNKNOWN: &str = "TBC";
const API_KEY_HEADER: &str = "x-api-key";
const VERSION_HEADER: &str = "anthropic-version";
const MOCK_INPUT_TOKENS: u64 = 1_200;
const MOCK_OUTPUT_TOKENS: u64 = 300;
/// The longest `POST /__mock/latency` may make every answer wait: a minute is already longer than
/// the real model takes, and an unbounded wait would hang whatever runs next against the mock.
pub const MAX_LATENCY_MS: u64 = 60_000;
/// Opens the client's message that answers clarifying questions (`ANSWERS_HEADING` in
/// `po-box-client`'s `clarification.service.ts`).
const ANSWERS_HEADING: &str = "My answers to your questions:";
/// What the client sends for a question the person skipped (`SKIPPED` there).
const SKIPPED: &str = "(skipped)";
/// The question the mock asks next to every bug draft, and the field its answer goes into.
const ENVIRONMENT_QUESTION: &str = "In which environment do you see it?";
const ENVIRONMENT_FIELD: &str = "environment";
/// What a field says when the person said it does not matter.
const NOT_NEEDED: &str = "Not needed.";

/// Words that make a bug, in English and Dutch (the language the Product Owners write in).
pub const BUG_WORDS: &[&str] = &["bug", "wrong", "fout", "klopt niet", "werkt niet", "kapot"];
/// Words that make a spike.
pub const SPIKE_WORDS: &[&str] = &["spike", "investigate", "uitzoeken", "onderzoek", "timebox"];
/// The moving parts a story draft is said to touch. Four of them, which the difficulty matrix that
/// ships with `po-box-server` makes 5 story points.
pub const STORY_MOVING_PARTS: &[&str] = &[
    "the list page",
    "the record store",
    "the search index",
    "the API",
];

/// Words that make a story.
pub const STORY_WORDS: &[&str] = &["story", "as a ", "als data", "als een", "wil ik", "zodat"];
/// Words that name a task outright (a task is also what anything without a keyword becomes).
pub const TASK_WORDS: &[&str] = &["task", "taak"];
/// Words that make clarifying questions instead of a draft.
pub const UNCLEAR_WORDS: &[&str] = &["unclear", "onduidelijk", "vaag"];
/// Words that ask to remove a draft.
pub const REMOVE_WORDS: &[&str] = &["verwijder", "remove", "delete", "weg met"];
/// Words that say what is still unknown does not matter.
pub const NOT_NEEDED_WORDS: &[&str] = &[
    "niet nodig",
    "not needed",
    "maakt niet uit",
    "doesn't matter",
];

/// The ticket types the mock drafts, spelt as the server's answer schema spells them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Bug,
    Spike,
    Story,
    Task,
}

impl Kind {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Bug => "bug",
            Self::Spike => "spike",
            Self::Story => "story",
            Self::Task => "task",
        }
    }
}

/// Whether the (lower-cased) words contain any of `keys`.
fn mentions(lower: &str, keys: &[&str]) -> bool {
    keys.iter().any(|key| lower.contains(key))
}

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
    latency: Duration,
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
        .route("/__mock/queue", post(queue_failure))
        .route("/__mock/latency", post(set_latency))
        .route("/__mock/reset", post(reset))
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
    let latency = mock.lock().latency;
    if !latency.is_zero() {
        tokio::time::sleep(latency).await;
    }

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
        let (own_words, context) = text.split_once(CONTEXT_MARKER).unwrap_or((&text, ""));
        let answer = canned_chat_answer(own_words, context);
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

/// Which kind of ticket some words are about, by keyword: a bug keyword wins over a spike one,
/// a spike one over a story one, and anything without one is a task.
fn kind_of(words: &str) -> Kind {
    named_kind(words).unwrap_or(Kind::Task)
}

/// The ticket type the words name, if any; `task`/`taak` counts, unlike in [`kind_of`] where a
/// task is also the fallback.
fn named_kind(words: &str) -> Option<Kind> {
    let lower = words.to_lowercase();
    [
        (Kind::Bug, BUG_WORDS),
        (Kind::Spike, SPIKE_WORDS),
        (Kind::Story, STORY_WORDS),
        (Kind::Task, TASK_WORDS),
    ]
    .into_iter()
    .find(|(_, keys)| mentions(&lower, keys))
    .map(|(kind, _)| kind)
}

/// The first eight words, without a leading list number or `Bug:`-style type label.
fn title_of(words: &str) -> String {
    let words = words.trim_start_matches(|c: char| {
        c.is_ascii_digit() || matches!(c, '.' | ')' | '-' | '*' | ' ')
    });
    let words = match words.split_once(':') {
        Some((label, rest)) if !label.contains(' ') && !rest.trim().is_empty() => rest,
        _ => words,
    };
    words
        .split_whitespace()
        .take(8)
        .collect::<Vec<_>>()
        .join(" ")
}

/// A canned draft for these words, and the sentence the reply says about it.
fn canned_draft(words: &str) -> (Value, &'static str) {
    let kind = kind_of(words);
    let (fields, reply) = match kind {
        Kind::Bug => (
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
                field(ENVIRONMENT_FIELD, "", &[]),
            ],
            "I drafted a bug. Which two counts do you see, and in which environment?",
        ),
        Kind::Spike => (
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
        ),
        Kind::Story => (
            vec![
                field(
                    "story",
                    "As a data steward, I want to see my draft records, so that I know what to finish.",
                    &[],
                ),
                field("context", "Stewards lose track of unfinished records.", &[]),
                field("affected_repositories", "", &["Health-RI/img2catalog"]),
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
        ),
        Kind::Task => (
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
        ),
    };
    let mut ticket = json!({"id": "new", "ticket_type": kind.as_str(), "title": title_of(words), "fields": fields});
    if matches!(kind, Kind::Story) {
        // A story comes with the moving parts its story points rest on, as the real assistant
        // names them; the server turns their number into points.
        ticket["story_points"] = json!({"moving_parts": STORY_MOVING_PARTS});
    }
    (ticket, reply)
}

/// The question the assistant asks next to a bug draft, with answers to pick.
fn environment_question() -> Value {
    json!({
        "question": ENVIRONMENT_QUESTION,
        "options": ["Production", "Acceptance", "Test"],
        "multi_select": false,
    })
}

/// The items of a list the person pasted: lines that start with a number or a bullet. A line
/// that ends in a question mark is not an item, so the numbered questions of an answer to
/// clarifying questions are not taken for a list of work.
fn list_items(own_words: &str) -> Vec<&str> {
    own_words
        .lines()
        .map(str::trim)
        .filter(|line| {
            let numbered = line.split_once(['.', ')']).is_some_and(|(number, _)| {
                !number.is_empty() && number.chars().all(|c| c.is_ascii_digit())
            });
            (numbered || line.starts_with("- ") || line.starts_with("* ")) && !line.ends_with('?')
        })
        .collect()
}

/// The drafts the server put in the turn's context, after the marker.
fn current_drafts(context: &str) -> Vec<Value> {
    context
        .split_once(DRAFTS_LABEL)
        .and_then(|(_, json)| serde_json::from_str::<Vec<Value>>(json.trim()).ok())
        .unwrap_or_default()
}

/// Removes the newest draft, or the newest of the type the words name.
fn remove(own_words: &str, drafts: &[Value]) -> Value {
    let target = named_kind(own_words).map_or_else(
        || drafts.last(),
        |kind| {
            drafts
                .iter()
                .rev()
                .find(|draft| draft["ticket_type"] == kind.as_str())
        },
    );
    let Some(target) = target else {
        return json!({
            "reply": "There is no such draft to remove.",
            "tickets": [], "remove": [], "questions": [],
        });
    };
    let title = target["title"].as_str().unwrap_or_default();
    json!({
        "reply": format!("I removed \"{title}\"."),
        "tickets": [], "remove": [target["id"].clone()], "questions": [],
    })
}

/// A follow-up about the newest draft: fills in what it still marks as unknown with what the
/// person wrote (or "Not needed."). This is what lets a review get a draft to ready by chatting,
/// as with the real assistant.
fn follow_up(own_words: &str, latest: &Value) -> Value {
    let lower = own_words.to_lowercase();
    let title = latest["title"].as_str().unwrap_or_default();
    let answer = if mentions(&lower, NOT_NEEDED_WORDS) {
        NOT_NEEDED.to_owned()
    } else {
        own_words
            .split_whitespace()
            .take(40)
            .collect::<Vec<_>>()
            .join(" ")
    };
    let mut updated = latest.clone();
    let mut changed = 0;
    if let Some(fields) = updated["fields"].as_array_mut() {
        for field in fields {
            if field["text"]
                .as_str()
                .is_some_and(|text| text.contains(UNKNOWN))
            {
                field["text"] = json!(answer);
                changed += 1;
            }
        }
    }
    if changed == 0 {
        return json!({
            "reply": format!("\"{title}\" has nothing left to fill in; it is ready to create."),
            "tickets": [], "remove": [], "questions": [],
        });
    }
    json!({
        "reply": format!("I updated \"{title}\"; it is ready to create."),
        "tickets": [updated], "remove": [], "questions": [],
    })
}

/// The questions and answers in the client's answers message (`1. question` then the answer
/// indented on the next line), or `None` when the words are not such a message. Skipped
/// questions are left out.
fn answers_of(own_words: &str) -> Option<Vec<(String, String)>> {
    let rest = own_words.trim_start().strip_prefix(ANSWERS_HEADING)?;
    let mut lines = rest.lines().map(str::trim).filter(|line| !line.is_empty());
    let mut answers = Vec::new();
    while let Some(line) = lines.next() {
        let question = line
            .split_once(". ")
            .filter(|(number, _)| number.chars().all(|c| c.is_ascii_digit()))
            .map_or(line, |(_, question)| question);
        let answer = lines.next().unwrap_or(SKIPPED);
        if answer != SKIPPED {
            answers.push((question.to_owned(), answer.to_owned()));
        }
    }
    Some(answers)
}

/// The answer to the client's answers message: each answer goes only where its question was
/// about. The environment answer fills the newest bug's environment field; any other answers
/// (to the questions about a vague request) become one new draft.
fn answer_questions(answers: &[(String, String)], drafts: &[Value]) -> Value {
    let (environment, others): (Vec<_>, Vec<_>) = answers
        .iter()
        .partition(|(question, _)| question == ENVIRONMENT_QUESTION);
    let mut tickets = Vec::new();
    let mut said = Vec::new();
    if let Some((_, answer)) = environment.first() {
        let bug = drafts
            .iter()
            .rev()
            .find(|draft| draft["ticket_type"] == Kind::Bug.as_str());
        if let Some(bug) = bug {
            let mut updated = bug.clone();
            if let Some(fields) = updated["fields"].as_array_mut() {
                for field in fields.iter_mut().filter(|f| f["key"] == ENVIRONMENT_FIELD) {
                    field["text"] = json!(answer);
                }
            }
            said.push(format!(
                "I noted the environment on \"{}\".",
                bug["title"].as_str().unwrap_or_default()
            ));
            tickets.push(updated);
        }
    }
    if !others.is_empty() {
        let words = others
            .iter()
            .map(|(_, answer)| answer.as_str())
            .collect::<Vec<_>>()
            .join("; ");
        let (ticket, reply) = canned_draft(&words);
        said.push(reply.to_owned());
        tickets.push(ticket);
    }
    if said.is_empty() {
        said.push("Thanks; there was nothing to change.".to_owned());
    }
    json!({"reply": said.join(" "), "tickets": tickets, "remove": [], "questions": []})
}

/// The canned answer to a chat turn, scripted by what the person wrote (see the crate docs).
fn canned_chat_answer(own_words: &str, context: &str) -> Value {
    let lower = own_words.to_lowercase();
    if let Some(answers) = answers_of(own_words) {
        return answer_questions(&answers, &current_drafts(context));
    }
    if mentions(&lower, UNCLEAR_WORDS) {
        return canned_clarifying_questions();
    }
    let items = list_items(own_words);
    if items.len() >= 2 {
        let tickets: Vec<Value> = items.iter().map(|item| canned_draft(item).0).collect();
        let bug = tickets
            .iter()
            .any(|ticket| ticket["ticket_type"] == Kind::Bug.as_str());
        return json!({
            "reply": format!("I drafted {} tickets, one per item of your list.", tickets.len()),
            "tickets": tickets,
            "remove": [],
            "questions": if bug { vec![environment_question()] } else { vec![] },
        });
    }
    let drafts = current_drafts(context);
    if !drafts.is_empty() && mentions(&lower, REMOVE_WORDS) {
        return remove(own_words, &drafts);
    }
    if let Some(latest) = drafts.last().filter(|_| named_kind(own_words).is_none()) {
        return follow_up(own_words, latest);
    }
    let (ticket, reply) = canned_draft(own_words);
    let bug = ticket["ticket_type"] == Kind::Bug.as_str();
    json!({
        "reply": reply,
        "tickets": [ticket],
        "remove": [],
        "questions": if bug { vec![environment_question()] } else { vec![] },
    })
}

#[derive(Debug, serde::Deserialize)]
struct QueueRequest {
    #[serde(default)]
    status: Option<u16>,
    #[serde(default)]
    refusal: bool,
    #[serde(default)]
    truncated: bool,
}

/// Lets a person (or a review) make the next answer fail, as `Mock::queue` does for a test:
/// `{"status": 529}` (an error status: 400 to 599), `{"refusal": true}` or `{"truncated": true}`.
/// Anything else, a success status included, is a 400 and queues nothing.
async fn queue_failure(State(mock): State<Mock>, Json(request): Json<QueueRequest>) -> StatusCode {
    let reply = match request {
        QueueRequest {
            status: Some(status @ 400..=599),
            ..
        } => Reply::Status(status),
        QueueRequest {
            status: Some(_), ..
        } => return StatusCode::BAD_REQUEST,
        QueueRequest { refusal: true, .. } => Reply::Refusal,
        QueueRequest {
            truncated: true, ..
        } => Reply::Truncated("{\"reply\": \"cut".to_owned()),
        _ => return StatusCode::BAD_REQUEST,
    };
    mock.queue(reply);
    StatusCode::NO_CONTENT
}

#[derive(Debug, serde::Deserialize)]
struct LatencyRequest {
    ms: u64,
}

/// Makes every answer wait this long first, so the screens can be seen while the real model,
/// which takes seconds, would still be thinking. More than [`MAX_LATENCY_MS`] is a 400.
async fn set_latency(State(mock): State<Mock>, Json(request): Json<LatencyRequest>) -> StatusCode {
    if request.ms > MAX_LATENCY_MS {
        return StatusCode::BAD_REQUEST;
    }
    mock.lock().latency = Duration::from_millis(request.ms);
    StatusCode::NO_CONTENT
}

/// Undoes what a person set: answers come at once again and nothing is queued. The recorded
/// requests stay, since tests count from them.
async fn reset(State(mock): State<Mock>) -> StatusCode {
    let mut inner = mock.lock();
    inner.latency = Duration::ZERO;
    inner.queue.clear();
    StatusCode::NO_CONTENT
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

#[cfg(test)]
// A test fails loudly on a missing value, which is what it should do.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    fn draft_with_id(words: &str, id: &str) -> Value {
        let (mut draft, _) = canned_draft(words);
        draft["id"] = json!(id);
        draft
    }

    fn field_text<'a>(ticket: &'a Value, key: &str) -> &'a str {
        ticket["fields"]
            .as_array()
            .unwrap()
            .iter()
            .find(|field| field["key"] == key)
            .unwrap()["text"]
            .as_str()
            .unwrap()
    }

    fn context_with(drafts: &Value) -> String {
        format!("\n{DRAFTS_LABEL} {drafts}")
    }

    #[test]
    fn a_dutch_bug_report_becomes_a_bug_with_a_question_about_the_environment() {
        let answer = canned_chat_answer("De export werkt niet meer sinds gisteren", "");
        assert_eq!(answer["tickets"][0]["ticket_type"], "bug");
        assert_eq!(
            answer["questions"][0]["question"],
            "In which environment do you see it?"
        );
    }

    #[test]
    fn a_pasted_list_becomes_one_draft_per_item_of_the_type_each_names() {
        let words = "Uit de refinement:\n1. Bug: de teller klopt niet\n2. Spike: uitzoeken of Pinia past\n3. Task: Node bijwerken";
        let answer = canned_chat_answer(words, "");
        let types: Vec<&str> = answer["tickets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|ticket| ticket["ticket_type"].as_str().unwrap())
            .collect();
        assert_eq!(types, ["bug", "spike", "task"]);
        assert_eq!(answer["tickets"][0]["title"], "de teller klopt niet");
    }

    #[test]
    fn answers_to_clarifying_questions_are_not_taken_for_a_list_of_work() {
        let words = "My answers to your questions:\n1. Which part of the product does this change?\n   The web form\n2. Which formats must it support?\n   Turtle";
        assert!(list_items(words).is_empty());
        assert_eq!(
            canned_chat_answer(words, "")["tickets"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn a_follow_up_fills_in_what_the_newest_draft_still_marks_as_unknown() {
        let (draft, _) = canned_draft("the count is wrong");
        let mut draft = draft;
        draft["id"] = json!("d1");
        let answer = canned_chat_answer("niet nodig", &context_with(&json!([draft])));
        let ticket = &answer["tickets"][0];
        assert_eq!(ticket["id"], "d1");
        let actual = ticket["fields"]
            .as_array()
            .unwrap()
            .iter()
            .find(|field| field["key"] == "actual")
            .unwrap();
        assert_eq!(actual["text"], "Not needed.");
    }

    #[test]
    fn a_follow_up_with_nothing_unknown_left_changes_nothing() {
        let (mut draft, _) = canned_draft("move the catalogue");
        draft["id"] = json!("d1");
        let answer = canned_chat_answer("Go on", &context_with(&json!([draft])));
        assert!(answer["tickets"].as_array().unwrap().is_empty());
        assert!(
            answer["reply"]
                .as_str()
                .unwrap()
                .contains("ready to create")
        );
    }

    #[test]
    fn asking_to_remove_removes_the_newest_draft() {
        let (mut draft, _) = canned_draft("move the catalogue");
        draft["id"] = json!("d1");
        let answer = canned_chat_answer("verwijder die maar", &context_with(&json!([draft])));
        assert_eq!(answer["remove"], json!(["d1"]));
    }

    #[test]
    fn naming_a_type_with_drafts_there_starts_a_new_draft_instead_of_changing_one() {
        let (mut draft, _) = canned_draft("move the catalogue");
        draft["id"] = json!("d1");
        let answer = canned_chat_answer(
            "As a data steward I want to see my drafts",
            &context_with(&json!([draft])),
        );
        assert_eq!(answer["tickets"][0]["id"], "new");
        assert_eq!(answer["tickets"][0]["ticket_type"], "story");
    }

    #[test]
    fn a_canned_story_names_the_repositories_it_affects_so_it_is_complete() {
        let (story, _) = canned_draft("As a data steward I want to see my drafts");
        let items = story["fields"]
            .as_array()
            .and_then(|fields| fields.iter().find(|f| f["key"] == "affected_repositories"))
            .and_then(|field| field["items"].as_array());
        assert!(items.is_some_and(|items| !items.is_empty()), "{story}");
    }

    #[test]
    fn the_environment_answer_fills_only_the_environment_of_the_newest_bug() {
        let bug = draft_with_id("the count is wrong", "d1");
        let words = format!("{ANSWERS_HEADING}\n1. {ENVIRONMENT_QUESTION}\n   Production");
        let answer = canned_chat_answer(&words, &context_with(&json!([bug])));
        let ticket = &answer["tickets"][0];
        assert_eq!(ticket["id"], "d1");
        assert_eq!(field_text(ticket, ENVIRONMENT_FIELD), "Production");
        // The other unknown is left alone: the answer was not about it.
        assert!(field_text(ticket, "actual").starts_with(UNKNOWN));
        assert!(!answer.to_string().contains(ANSWERS_HEADING));
    }

    #[test]
    fn a_skipped_environment_question_changes_nothing() {
        let bug = draft_with_id("the count is wrong", "d1");
        let words = format!("{ANSWERS_HEADING}\n1. {ENVIRONMENT_QUESTION}\n   {SKIPPED}");
        let answer = canned_chat_answer(&words, &context_with(&json!([bug])));
        assert!(answer["tickets"].as_array().unwrap().is_empty());
    }

    #[test]
    fn removing_a_named_type_removes_the_newest_draft_of_that_type() {
        let drafts = json!([
            draft_with_id("the count is wrong", "d1"),
            draft_with_id("move the catalogue", "d2"),
        ]);
        let answer = canned_chat_answer("verwijder de bug", &context_with(&drafts));
        assert_eq!(answer["remove"], json!(["d1"]));
        assert!(answer["tickets"].as_array().unwrap().is_empty());
    }

    #[test]
    fn naming_a_task_with_drafts_there_starts_a_new_task() {
        let drafts = json!([draft_with_id("the count is wrong", "d1")]);
        let answer = canned_chat_answer("Een taak: Node bijwerken", &context_with(&drafts));
        assert_eq!(answer["tickets"][0]["id"], "new");
        assert_eq!(answer["tickets"][0]["ticket_type"], "task");
    }

    #[test]
    fn every_dutch_keyword_reaches_its_path() {
        for (words, kind) in [
            ("de teller klopt niet", "bug"),
            ("de export is kapot", "bug"),
            ("een fout in het formulier", "bug"),
            ("onderzoek naar caching", "spike"),
            ("een timebox van twee dagen", "spike"),
            ("als een steward wil ik mijn concepten zien", "story"),
            ("zodat ik weet wat af moet", "story"),
            ("de server bijwerken", "task"),
        ] {
            assert_eq!(kind_of(words).as_str(), kind, "{words}");
        }
        for words in ["dit is vaag", "nog onduidelijk"] {
            assert!(
                canned_chat_answer(words, "")["tickets"]
                    .as_array()
                    .unwrap()
                    .is_empty()
            );
        }
        let drafts = json!([draft_with_id("the count is wrong", "d1")]);
        for words in ["maakt niet uit", "niet nodig"] {
            let answer = canned_chat_answer(words, &context_with(&drafts));
            assert_eq!(field_text(&answer["tickets"][0], "actual"), NOT_NEEDED);
        }
        let answer = canned_chat_answer("weg met die", &context_with(&drafts));
        assert_eq!(answer["remove"], json!(["d1"]));
    }

    #[test]
    fn a_bug_keyword_wins_over_a_spike_one_and_a_spike_one_over_a_story_one() {
        assert_eq!(kind_of("uitzoeken waarom het kapot is"), Kind::Bug);
        assert_eq!(
            kind_of("als een steward wil ik dat we uitzoeken"),
            Kind::Spike
        );
    }

    async fn post(router: &Router, path: &str, body: &str) -> StatusCode {
        router
            .clone()
            .oneshot(
                Request::post(path)
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_owned()))
                    .unwrap(),
            )
            .await
            .unwrap()
            .status()
    }

    async fn ask(router: &Router) -> (StatusCode, Value) {
        let body = json!({
            "model": "m", "max_tokens": 10,
            "messages": [{"role": "user", "content": "move the catalogue"}],
            "output_config": {"format": {"schema": {"properties": {"tickets": {}}}}},
        });
        let response = router
            .clone()
            .oneshot(
                Request::post("/v1/messages")
                    .header("content-type", "application/json")
                    .header(API_KEY_HEADER, "k")
                    .header(VERSION_HEADER, "2023-06-01")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    #[tokio::test]
    async fn queued_failures_are_answered_in_order_then_canned_answers_resume() {
        let (router, _) = app();
        assert_eq!(
            post(&router, "/__mock/queue", r#"{"status": 529}"#).await,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            post(&router, "/__mock/queue", r#"{"refusal": true}"#).await,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            post(&router, "/__mock/queue", r#"{"truncated": true}"#).await,
            StatusCode::NO_CONTENT
        );

        assert_eq!(ask(&router).await.0.as_u16(), 529);
        assert_eq!(ask(&router).await.1["stop_reason"], "refusal");
        assert_eq!(ask(&router).await.1["stop_reason"], "max_tokens");
        let (status, body) = ask(&router).await;
        assert_eq!(
            (status, body["stop_reason"].as_str()),
            (StatusCode::OK, Some("end_turn"))
        );
    }

    #[tokio::test]
    async fn a_queue_request_that_names_no_failure_is_refused_and_queues_nothing() {
        let (router, _) = app();
        for body in ["{}", r#"{"status": 200}"#, r#"{"status": 99}"#] {
            assert_eq!(
                post(&router, "/__mock/queue", body).await,
                StatusCode::BAD_REQUEST,
                "{body}"
            );
        }
        assert!(
            post(&router, "/__mock/queue", "not json")
                .await
                .is_client_error()
        );
        assert_eq!(ask(&router).await.0, StatusCode::OK);
    }

    #[tokio::test]
    async fn latency_is_bounded_and_a_reset_undoes_it_and_the_queue() {
        let (router, mock) = app();
        let over = format!(r#"{{"ms": {}}}"#, MAX_LATENCY_MS + 1);
        assert_eq!(
            post(&router, "/__mock/latency", &over).await,
            StatusCode::BAD_REQUEST
        );
        assert!(
            post(&router, "/__mock/latency", "{}")
                .await
                .is_client_error()
        );
        assert_eq!(
            post(&router, "/__mock/latency", r#"{"ms": 5000}"#).await,
            StatusCode::NO_CONTENT
        );
        assert_eq!(mock.lock().latency, Duration::from_secs(5));
        post(&router, "/__mock/queue", r#"{"status": 529}"#).await;

        assert_eq!(
            post(&router, "/__mock/reset", "").await,
            StatusCode::NO_CONTENT
        );
        assert!(mock.lock().latency.is_zero());
        assert_eq!(ask(&router).await.0, StatusCode::OK);
    }

    #[tokio::test]
    async fn latency_applies_to_queued_replies_too() {
        let (router, _) = app();
        post(&router, "/__mock/latency", r#"{"ms": 200}"#).await;
        post(&router, "/__mock/queue", r#"{"status": 529}"#).await;
        let started = std::time::Instant::now();
        assert_eq!(ask(&router).await.0.as_u16(), 529);
        assert!(started.elapsed() >= Duration::from_millis(200));
    }
}
