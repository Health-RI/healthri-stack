//! The whole flow over real HTTP: chat, choosing an epic, and creating the ticket, against the
//! Anthropic and Jira mocks from `tools/` (see their crate docs for what they do and do not
//! prove).

// A failed unwrap is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use serde_json::{Value, json};
use support::{API_KEY, Harness, OWNER_EMAIL, principal, product_owner, start};

fn chat_body(product: &str, text: &str, drafts: &Value) -> Value {
    json!({
        "product_id": product,
        "messages": [{"role": "user", "content": text}],
        "drafts": drafts,
    })
}

/// A complete task draft.
fn complete_task() -> Value {
    json!({
        "id": "draft-1", "ticket_type": "task", "title": "Move the catalogue",
        "fields": [
            {"key": "context", "text": "Needed before the release.", "items": []},
            {"key": "todo", "text": "", "items": ["Agree the approach", "Do the work"]},
            {"key": "dependencies", "text": "", "items": ["N/A"]},
            {"key": "out_of_scope", "text": "", "items": ["Anything else"]},
        ],
    })
}

async fn create(h: &Harness, draft: &Value, epic: Option<&str>, key: &str) -> (u16, Value) {
    h.post(
        "/tickets",
        &json!({"product_id": "alpha", "draft": draft, "epic_key": epic, "idempotency_key": key}),
    )
    .await
}

#[tokio::test]
async fn chatting_returns_a_draft_shaped_by_its_template() {
    let h = start(product_owner()).await;
    let (status, body) = h
        .post(
            "/chat",
            &chat_body("alpha", "There is a bug in the dataset count", &json!([])),
        )
        .await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(body["drafts"][0]["id"], "draft-1");
    assert_eq!(body["drafts"][0]["ticket_type"], "bug");
    let keys: Vec<&str> = body["drafts"][0]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["key"].as_str().unwrap())
        .collect();
    assert_eq!(
        keys,
        [
            "context",
            "reproduction_steps",
            "expected",
            "actual",
            "possible_solution",
            "impact",
            "environment"
        ]
    );
}

#[tokio::test]
async fn the_request_to_the_model_carries_the_key_only_as_a_header_and_the_settings_asked_for() {
    let h = start(product_owner()).await;
    h.post("/chat", &chat_body("alpha", "a task please", &json!([])))
        .await;

    let requests = h.anthropic.requests();
    assert_eq!(requests.len(), 1);
    let sent = &requests[0];
    assert_eq!(sent.headers["x-api-key"], API_KEY);
    assert_eq!(sent.headers["anthropic-version"], "2026-10-21");
    assert!(
        !sent.body.to_string().contains(API_KEY),
        "the key must not be in the body"
    );
    assert_eq!(sent.body["model"], "claude-sonnet-5-5");
    assert_eq!(sent.body["output_config"]["effort"], "medium");
    assert_eq!(sent.body["cache_control"]["type"], "ephemeral");
    // The product's description and the templates are in the system prompt.
    let system = sent.body["system"].as_str().unwrap();
    assert!(system.contains("The alpha product."));
    assert!(system.contains("acceptance_criteria"));
}

#[tokio::test]
async fn the_current_drafts_go_with_the_last_message_so_the_model_can_change_them() {
    let h = start(product_owner()).await;
    h.post(
        "/chat",
        &chat_body("alpha", "change it", &json!([complete_task()])),
    )
    .await;

    let sent = &h.anthropic.requests()[0];
    let last = sent.body["messages"].as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(last.starts_with("change it"));
    assert!(last.contains("Move the catalogue"));
}

#[tokio::test]
async fn a_product_without_a_spike_type_never_gets_a_spike_draft() {
    let h = start(product_owner()).await;
    let (status, body) = h
        .post(
            "/chat",
            &chat_body("beta", "please investigate options", &json!([])),
        )
        .await;
    assert_eq!(status, 200);
    // The mock answers a spike for "investigate"; beta's Jira project has no Spike type.
    assert_eq!(body["drafts"], json!([]));
}

#[tokio::test]
async fn someone_without_the_role_is_refused_everywhere_and_the_model_is_never_called() {
    let h = start(principal(&[], Some(OWNER_EMAIL))).await;
    let (chat, _) = h.post("/chat", &chat_body("alpha", "hi", &json!([]))).await;
    let (epics, _) = h.get("/products/alpha/epics").await;
    let (preview, _) = h
        .post(
            "/tickets/preview",
            &json!({"product_id": "alpha", "draft": complete_task(), "epic_key": "IMPL-1"}),
        )
        .await;
    let (made, _) = create(&h, &complete_task(), Some("IMPL-1"), "k").await;

    assert_eq!([chat, epics, preview, made], [403; 4]);
    assert!(h.anthropic.requests().is_empty());
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn an_unknown_product_and_a_broken_conversation_are_rejected_before_any_call() {
    let h = start(product_owner()).await;
    let (unknown, _) = h.post("/chat", &chat_body("nope", "hi", &json!([]))).await;
    let (empty, _) = h
        .post(
            "/chat",
            &json!({"product_id": "alpha", "messages": [], "drafts": []}),
        )
        .await;
    assert_eq!((unknown, empty), (404, 422));
    assert!(h.anthropic.requests().is_empty());
}

#[tokio::test]
async fn an_assistant_failure_becomes_a_502_a_refusal_a_422_and_never_leaks_details() {
    use anthropic_mock::Reply;
    let h = start(product_owner()).await;

    h.anthropic.queue(Reply::Status(529));
    let (down, body) = h.post("/chat", &chat_body("alpha", "hi", &json!([]))).await;
    assert_eq!(down, 502);
    assert!(!body.to_string().contains("injected"));

    h.anthropic.queue(Reply::Refusal);
    let (refused, _) = h.post("/chat", &chat_body("alpha", "hi", &json!([]))).await;
    assert_eq!(refused, 422);

    h.anthropic
        .queue(Reply::Truncated("{\"reply\": \"cut".to_owned()));
    let (cut, _) = h.post("/chat", &chat_body("alpha", "hi", &json!([]))).await;
    assert_eq!(cut, 502);

    h.anthropic.queue(Reply::Text("not json at all".to_owned()));
    let (garbled, _) = h.post("/chat", &chat_body("alpha", "hi", &json!([]))).await;
    assert_eq!(garbled, 502);
}

#[tokio::test]
async fn epics_are_open_only_searchable_and_paged() {
    let h = start(product_owner()).await;
    let (status, all) = h.get("/products/alpha/epics").await;
    assert_eq!(status, 200);
    // IMPL-3 is done, so it is not offered.
    assert_eq!(all["total"], 2);
    assert_eq!(all["items"][0]["key"], "IMPL-1");

    let (_, found) = h.get("/products/alpha/epics?q=xnat").await;
    assert_eq!(
        (found["total"].clone(), found["items"][0]["key"].clone()),
        (json!(1), json!("IMPL-2"))
    );

    let (_, second) = h.get("/products/alpha/epics?page=2&page_size=1").await;
    assert_eq!(
        (second["total"].clone(), second["items"][0]["key"].clone()),
        (json!(2), json!("IMPL-2"))
    );

    let (bad, _) = h.get("/products/alpha/epics?page=0").await;
    assert_eq!(bad, 422);

    // Epics are per project: beta's list is FDP's.
    let (_, beta) = h.get("/products/beta/epics").await;
    assert_eq!(beta["items"][0]["key"], "FDP-1");
}

#[tokio::test]
async fn an_epic_is_suggested_and_only_ever_one_that_exists() {
    use anthropic_mock::Reply;
    let h = start(product_owner()).await;
    let body = json!({"draft": complete_task()});

    let (status, suggestion) = h.post("/products/alpha/epics/suggest", &body).await;
    assert_eq!(status, 200, "{suggestion}");
    assert_eq!(suggestion["epic"]["key"], "IMPL-1");

    h.anthropic
        .queue(Reply::Text(json!({"epic_key": "IMPL-999"}).to_string()));
    let (_, invented) = h.post("/products/alpha/epics/suggest", &body).await;
    assert_eq!(
        invented["epic"],
        Value::Null,
        "an invented key must not get through"
    );

    // A closed epic is not in the list the model was shown, so it cannot come back either.
    h.anthropic
        .queue(Reply::Text(json!({"epic_key": "IMPL-3"}).to_string()));
    let (_, closed) = h.post("/products/alpha/epics/suggest", &body).await;
    assert_eq!(closed["epic"], Value::Null);
}

#[tokio::test]
async fn a_ready_ticket_is_created_in_jira_as_the_product_owner_under_the_chosen_epic() {
    let h = start(product_owner()).await;
    let (status, created) = create(&h, &complete_task(), Some("IMPL-2"), "attempt-1").await;

    assert_eq!(status, 200, "{created}");
    assert_eq!(created["key"], "IMPL-100");
    assert!(
        created["url"]
            .as_str()
            .unwrap()
            .ends_with("/browse/IMPL-100")
    );

    let issues = h.jira.issues();
    assert_eq!(issues.len(), 1);
    let issue = &issues[0];
    assert_eq!(issue.project, "IMPL");
    assert_eq!(issue.issue_type, "Task");
    assert_eq!(issue.summary, "Move the catalogue");
    assert_eq!(issue.reporter_account_id, "acc-owner");
    assert_eq!(issue.parent.as_deref(), Some("IMPL-2"));
    assert_eq!(issue.labels, ["po-box"]);
    assert_eq!(issue.description["type"], "doc");
    assert!(issue.description.to_string().contains("Agree the approach"));
}

#[tokio::test]
async fn creating_twice_with_the_same_key_makes_one_ticket() {
    let h = start(product_owner()).await;
    let (_, first) = create(&h, &complete_task(), Some("IMPL-1"), "same").await;
    let (_, again) = create(&h, &complete_task(), Some("IMPL-1"), "same").await;
    let (_, other) = create(&h, &complete_task(), Some("IMPL-1"), "different").await;

    assert_eq!(first["key"], again["key"]);
    assert_ne!(first["key"], other["key"]);
    assert_eq!(h.jira.issues().len(), 2);
}

#[tokio::test]
async fn a_draft_that_still_says_tbc_is_not_created() {
    let h = start(product_owner()).await;
    let mut draft = complete_task();
    draft["fields"][0]["text"] = json!("TBC: who needs this");
    let (status, body) = create(&h, &draft, Some("IMPL-1"), "k").await;

    assert_eq!(status, 422);
    assert!(body["error"].as_str().unwrap().contains("TBC"));
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn no_epic_or_a_closed_or_foreign_one_blocks_creation() {
    let h = start(product_owner()).await;
    for epic in [None, Some("IMPL-3"), Some("FDP-1"), Some("IMPL-404")] {
        let (status, body) = create(&h, &complete_task(), epic, &format!("k-{epic:?}")).await;
        assert_eq!(status, 422, "{epic:?}: {body}");
    }
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn a_type_the_project_has_no_issue_type_for_blocks_creation() {
    let h = start(product_owner()).await;
    let mut spike = complete_task();
    spike["ticket_type"] = json!("spike");
    let (status, body) = h
        .post(
            "/tickets",
            &json!({"product_id": "beta", "draft": spike, "epic_key": "FDP-1", "idempotency_key": "k"}),
        )
        .await;
    assert_eq!(status, 422);
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .contains("no spike issue type")
    );
}

#[tokio::test]
async fn without_a_matching_jira_account_nothing_is_created_not_even_as_the_service_account() {
    for email in [Some("nobody@example.org"), None] {
        let h = start(principal(&["product-owner"], email)).await;
        let (status, body) = create(&h, &complete_task(), Some("IMPL-1"), "k").await;
        assert_eq!(status, 422, "{body}");
        assert!(h.jira.issues().is_empty(), "{email:?}");
    }
}

#[tokio::test]
async fn an_inactive_jira_account_does_not_count_as_a_match() {
    let h = start(principal(&["product-owner"], Some("gone@example.org"))).await;
    h.jira.add_user(jira_mock::User {
        account_id: "acc-gone".to_owned(),
        display_name: "Gone".to_owned(),
        email: "gone@example.org".to_owned(),
        active: false,
        email_hidden: false,
        avatar_url: None,
    });
    let (status, _) = create(&h, &complete_task(), Some("IMPL-1"), "k").await;
    assert_eq!(status, 422);
}

#[tokio::test]
async fn the_preview_lists_what_is_missing_without_creating_anything() {
    let h = start(product_owner()).await;
    let mut draft = complete_task();
    draft["title"] = json!("");
    let (status, preview) = h
        .post(
            "/tickets/preview",
            &json!({"product_id": "alpha", "draft": draft, "epic_key": null}),
        )
        .await;

    assert_eq!(status, 200);
    assert_eq!(preview["ready"], false);
    let problems = preview["problems"].to_string();
    assert!(problems.contains("title"));
    assert!(problems.contains("epic"));
    assert_eq!(preview["reporter"], "Olivia Owner");
    assert_eq!(preview["issue_type"], "Task");
    assert!(h.jira.issues().is_empty());

    let (_, ready) = h
        .post(
            "/tickets/preview",
            &json!({"product_id": "alpha", "draft": complete_task(), "epic_key": "IMPL-1"}),
        )
        .await;
    assert_eq!(ready["ready"], true);
    assert_eq!(ready["epic"]["summary"], "Metadata automation");
}

#[tokio::test]
async fn jira_being_down_is_a_502_and_a_failed_attempt_can_be_retried_with_the_same_key() {
    let h = start(product_owner()).await;
    h.jira.fail_create_with(Some(503));
    let (down, _) = create(&h, &complete_task(), Some("IMPL-1"), "k1").await;
    assert_eq!(down, 502);

    // A failed attempt is not remembered: retrying with the same key can still succeed.
    h.jira.fail_create_with(None);
    let (retry, _) = create(&h, &complete_task(), Some("IMPL-1"), "k1").await;
    assert_eq!(retry, 200);
}

#[tokio::test]
async fn an_idempotency_key_is_required() {
    let h = start(product_owner()).await;
    let (status, _) = create(&h, &complete_task(), Some("IMPL-1"), "   ").await;
    assert_eq!(status, 422);
}

#[tokio::test]
async fn a_message_that_looks_like_personal_data_is_held_back_before_the_model_sees_it() {
    let h = start(product_owner()).await;
    let body = chat_body(
        "alpha",
        "Patient jan@example.org has a wrong count, call 06-12345678",
        &json!([]),
    );

    let (status, held) = h.post("/chat", &body).await;

    assert_eq!(status, 409, "{held}");
    assert_eq!(held["kinds"], json!(["email", "phone"]));
    // The text itself is never echoed back, and nothing reached the assistant.
    assert!(!held.to_string().contains("jan@example.org"));
    assert!(h.anthropic.requests().is_empty());
}

#[tokio::test]
async fn confirming_sends_the_held_message_and_only_the_newest_message_is_checked() {
    let h = start(product_owner()).await;
    let mut body = chat_body(
        "alpha",
        "Patient jan@example.org has a wrong count",
        &json!([]),
    );
    body["acknowledge_personal_data"] = json!(true);
    let (status, _) = h.post("/chat", &body).await;
    assert_eq!(status, 200);
    assert_eq!(h.anthropic.requests().len(), 1);

    // The earlier message still holds the email, but it was already confirmed: only the newest
    // message is checked on the next turn.
    let next = json!({
        "product_id": "alpha",
        "messages": [
            {"role": "user", "content": "Patient jan@example.org has a wrong count"},
            {"role": "assistant", "content": "Drafted."},
            {"role": "user", "content": "make it a task"},
        ],
        "drafts": [],
    });
    let (status, _) = h.post("/chat", &next).await;
    assert_eq!(status, 200);
}
