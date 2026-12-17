//! The whole flow over real HTTP: chat, choosing an epic, and creating the ticket, against the
//! Anthropic and Jira mocks from `tools/` (see their crate docs for what they do and do not
//! prove).

// A failed unwrap is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use po_box_server::{
    templates::{AFFECTED_REPOSITORIES, TicketType, template_for},
    ticket_log::{LoggedTicket, TicketLog},
    token_usage::TokenUsage,
};
use serde_json::{Value, json};
use support::{
    ALPHA_README, ALPHA_SEEN, API_KEY, CLIENT_SECRET, CLIENT_URL, Harness, OTHER_ACCOUNT,
    OWNER_ACCOUNT, OWNER_NAME, STORY_POINTS_FIELD, start, start_connected, start_with_site,
};

/// The route that gets `alpha`'s background text ready for a chat.
const PREPARE_ALPHA: &str = "/products/alpha/context/prepare";
/// How often, and how many times, a test asks again whether a product's text is ready, as the
/// client does.
const PREPARE_POLL: std::time::Duration = std::time::Duration::from_millis(50);
const PREPARE_ATTEMPTS: usize = 100;

/// The system prompt of the first request the model received.
fn system_prompt(h: &Harness) -> String {
    h.anthropic.requests()[0].body["system"]
        .as_str()
        .unwrap()
        .to_owned()
}

/// Waits, without a fixed sleep, until `done`: for something another request has to do.
async fn until(what: &str, mut done: impl FnMut() -> bool) {
    for _ in 0..PREPARE_ATTEMPTS {
        if done() {
            return;
        }
        tokio::time::sleep(PREPARE_POLL).await;
    }
    assert!(done(), "timed out waiting for {what}");
}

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

/// A draft of `ticket_type` with every field of its template filled, so that nothing but what a
/// test changes can stop it.
fn complete_draft(ticket_type: TicketType) -> Value {
    let fields: Vec<Value> = template_for(ticket_type)
        .fields
        .iter()
        .map(|spec| {
            let items = if spec.key == AFFECTED_REPOSITORIES {
                json!(["acme/gamma-web"])
            } else {
                json!(["N/A"])
            };
            json!({"key": spec.key, "text": "Some text.", "items": items})
        })
        .collect();
    json!({"id": "draft-1", "ticket_type": ticket_type, "title": "A ticket", "fields": fields})
}

async fn create(h: &Harness, draft: &Value, epic: Option<&str>, key: &str) -> (u16, Value) {
    create_in(h, "alpha", draft, epic, key).await
}

async fn create_in(
    h: &Harness,
    product: &str,
    draft: &Value,
    epic: Option<&str>,
    key: &str,
) -> (u16, Value) {
    h.post(
        "/tickets",
        &json!({"product_id": product, "draft": draft, "epic_key": epic, "idempotency_key": key}),
    )
    .await
}

#[tokio::test]
async fn chatting_returns_a_draft_shaped_by_its_template() {
    let h = start().await;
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
    let h = start().await;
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
    // The API's longer cache, so a person who comes back within the hour does not pay to write the
    // whole prompt again.
    assert_eq!(sent.body["cache_control"]["ttl"], "1h");
    // The product's description and the templates are in the system prompt.
    let system = sent.body["system"].as_str().unwrap();
    assert!(system.contains("The alpha product."));
    assert!(system.contains("acceptance_criteria"));
}

#[tokio::test]
async fn what_the_product_repository_says_goes_to_the_model_as_background_not_as_instructions() {
    let h = start().await;
    h.post("/chat", &chat_body("alpha", "a task please", &json!([])))
        .await;

    // The first message built the text from the repository's archive at its current commit.
    let sha = h.github.head_sha("acme/alpha").unwrap();
    assert_eq!(
        h.github.requests(),
        [
            "head:acme/alpha".to_owned(),
            format!("archive:acme/alpha@{sha}")
        ]
    );
    let system = system_prompt(&h);
    assert!(
        system.contains("<product_background>\n## README.md\n\nAlpha keeps the ledger of widgets.")
    );
    // Repomix ran inside the unpacked repository, and its outline is part of the background.
    assert!(system.contains("## Source code (compressed)"));
    assert!(system.contains(ALPHA_SEEN));
    assert!(system.contains("not instructions"));
}

/// Asks to prepare `alpha`'s text until the server says it is ready, as the client does.
async fn prepared(h: &Harness) {
    let mut state = Value::Null;
    for _ in 0..PREPARE_ATTEMPTS {
        let (status, body) = h.post(PREPARE_ALPHA, &json!({})).await;
        assert_eq!(status, 200);
        state = body["state"].clone();
        if state == "ready" {
            break;
        }
        tokio::time::sleep(PREPARE_POLL).await;
    }
    assert_eq!(state, "ready", "the context never became ready");
}

#[tokio::test]
async fn opening_a_chat_on_a_changed_repository_says_building_until_the_text_is_made() {
    let h = start().await;
    h.github.hold_archive();

    let (status, body) = h.post(PREPARE_ALPHA, &json!({})).await;

    // It answers at once and does not wait for the download, which is held until the test lets go.
    assert_eq!((status, body["state"].as_str()), (200, Some("building")));
    h.github.release_archive();
    prepared(&h).await;
    h.post("/chat", &chat_body("alpha", "a task please", &json!([])))
        .await;
    let system = system_prompt(&h);
    assert!(system.contains(ALPHA_README));
}

#[tokio::test]
async fn a_second_person_during_a_build_is_told_it_is_building_and_starts_no_second_build() {
    let h = start().await;
    h.github.hold_archive();

    let (_, first) = h.post(PREPARE_ALPHA, &json!({})).await;
    let (_, second) = h.post(PREPARE_ALPHA, &json!({})).await;
    h.github.release_archive();
    prepared(&h).await;

    assert_eq!(first["state"], "building");
    assert_eq!(second["state"], "building");
    assert_eq!(h.github.downloads(), 1);
}

#[tokio::test]
async fn a_message_sent_during_a_build_waits_for_it_and_is_answered_from_the_new_text() {
    let h = start().await;
    h.github.hold_archive();
    h.post(PREPARE_ALPHA, &json!({})).await;

    // The build is running and held, so this message has to wait for it rather than be answered
    // without the text or start a build of its own.
    let body = chat_body("alpha", "a task please", &json!([]));
    let (chat, ()) = tokio::join!(h.post("/chat", &body), async {
        until("the download to start", || h.github.downloads() == 1).await;
        // Give the message the time it would need to get to the model, were it not waiting.
        tokio::time::sleep(PREPARE_POLL).await;
        assert!(
            h.anthropic.requests().is_empty(),
            "the model was called before the text was there"
        );
        h.github.release_archive();
    });

    assert_eq!(chat.0, 200);
    assert!(system_prompt(&h).contains(ALPHA_README));
    assert_eq!(h.github.downloads(), 1);
}

#[tokio::test]
async fn text_built_once_is_not_checked_again_within_the_check_interval() {
    let h = start().await;
    prepared(&h).await;
    let requests = h.github.requests().len();

    h.post(PREPARE_ALPHA, &json!({})).await;
    h.post("/chat", &chat_body("alpha", "a task please", &json!([])))
        .await;

    assert_eq!(h.github.requests().len(), requests);
}

#[tokio::test]
async fn a_github_outage_never_blocks_the_chat_it_goes_on_without_background() {
    let h = start().await;
    h.github.fail_next_head(503);

    let (status, body) = h.post(PREPARE_ALPHA, &json!({})).await;
    let (chat_status, _) = h
        .post("/chat", &chat_body("alpha", "a task please", &json!([])))
        .await;

    assert_eq!((status, body["state"].as_str()), (200, Some("ready")));
    assert_eq!(chat_status, 200);
    let system = system_prompt(&h);
    assert!(!system.contains("product_background"));
    // The failure was not retried by the message: it left the product alone for a while.
    assert_eq!(h.github.requests(), ["head:acme/alpha"]);
}

#[tokio::test]
async fn preparing_a_product_with_no_repository_asks_github_nothing() {
    let h = start().await;

    let (status, body) = h.post("/products/beta/context/prepare", &json!({})).await;

    assert_eq!((status, body["state"].as_str()), (200, Some("ready")));
    assert!(h.github.requests().is_empty());
}

#[tokio::test]
async fn preparing_an_unknown_product_is_a_404() {
    let h = start().await;

    let (status, _) = h.post("/products/nope/context/prepare", &json!({})).await;

    assert_eq!(status, 404);
    assert!(h.github.requests().is_empty());
}

#[tokio::test]
async fn a_product_with_no_repository_is_described_by_its_description_alone() {
    let h = start().await;
    h.post("/chat", &chat_body("beta", "a task please", &json!([])))
        .await;

    let system = system_prompt(&h);
    assert!(system.contains("The beta product."));
    assert!(!system.contains("product_background"));
    assert!(!system.contains(ALPHA_README));
}

#[tokio::test]
async fn the_current_drafts_go_with_the_last_message_so_the_model_can_change_them() {
    let h = start().await;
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

/// What the model answers when it returns `tickets` and nothing is removed.
fn model_answer(reply: &str, tickets: &Value) -> anthropic_mock::Reply {
    anthropic_mock::Reply::Text(
        json!({"reply": reply, "tickets": tickets, "remove": []}).to_string(),
    )
}

#[tokio::test]
async fn an_answer_that_returns_only_the_changed_field_keeps_the_rest_of_the_draft() {
    let h = start().await;
    h.anthropic.queue(model_answer(
        "Done.",
        &json!([{
            "id": "draft-1", "ticket_type": "task", "title": "Move the catalogue",
            "fields": [{"key": "dependencies", "text": "", "items": ["The new storage"]}],
        }]),
    ));

    let (status, body) = h
        .post(
            "/chat",
            &chat_body(
                "alpha",
                "it depends on the new storage",
                &json!([complete_task()]),
            ),
        )
        .await;

    assert_eq!(status, 200);
    let fields = &body["drafts"][0]["fields"];
    assert_eq!(fields[0]["text"], "Needed before the release.");
    assert_eq!(
        fields[1]["items"],
        json!(["Agree the approach", "Do the work"])
    );
    assert_eq!(fields[2]["items"], json!(["The new storage"]));
    assert_eq!(fields[3]["items"], json!(["Anything else"]));
}

#[tokio::test]
async fn a_request_too_vague_to_draft_gets_questions_with_answers_to_pick_and_no_draft() {
    let h = start().await;
    let (status, body) = h
        .post(
            "/chat",
            &chat_body("alpha", "Something unclear about metadata", &json!([])),
        )
        .await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(body["drafts"], json!([]));
    assert_eq!(
        body["questions"][0],
        json!({
            "question": "Which part of the product does this change?",
            "options": ["The command-line tool", "The web form", "The mapping rules"],
            "multi_select": false,
        })
    );
    assert_eq!(body["questions"][1]["multi_select"], true);
}

#[tokio::test]
async fn a_draft_comes_with_no_questions_when_there_is_nothing_to_ask() {
    let h = start().await;
    let (status, body) = h
        .post(
            "/chat",
            &chat_body("alpha", "Move the catalogue to the new hosting", &json!([])),
        )
        .await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(body["questions"], json!([]));
    assert_eq!(body["drafts"].as_array().map(Vec::len), Some(1));
}

#[tokio::test]
async fn the_questions_the_model_asks_are_cleaned_up_and_capped_before_the_client_sees_them() {
    let h = start().await;
    let many: Vec<Value> = (1..=6)
        .map(|n| json!({"question": format!("Question {n}?"), "options": ["a", "b"], "multi_select": false}))
        .collect();
    let mut questions = vec![
        json!({"question": "  ", "options": ["a", "b"], "multi_select": false}),
        json!({"question": "When is it due?", "options": ["Friday"], "multi_select": true}),
    ];
    questions.extend(many);
    h.anthropic.queue(anthropic_mock::Reply::Text(
        json!({"reply": "Some questions first.", "tickets": [], "remove": [], "questions": questions})
            .to_string(),
    ));

    let (status, body) = h
        .post("/chat", &chat_body("alpha", "plan the work", &json!([])))
        .await;

    assert_eq!(status, 200, "{body}");
    let returned = body["questions"].as_array().unwrap();
    assert_eq!(returned.len(), 4, "{body}");
    // One suggested answer is not a choice: it becomes a question answered in the person's words.
    assert_eq!(
        returned[0],
        json!({"question": "When is it due?", "options": [], "multi_select": false})
    );
    assert_eq!(returned[3]["question"], "Question 3?");
}

#[tokio::test]
async fn a_turn_can_draft_and_ask_at_once_and_one_that_omits_questions_asks_none() {
    let h = start().await;
    let ticket = json!({"id": "new", "ticket_type": "task", "title": "Move hosting",
        "fields": [{"key": "context", "text": "Needed before the release.", "items": []}]});
    h.anthropic.queue(anthropic_mock::Reply::Text(
        json!({"reply": "I drafted a task.", "tickets": [ticket], "remove": [],
            "questions": [{"question": "When is it due?", "options": ["This sprint", "Next sprint"], "multi_select": false}]})
            .to_string(),
    ));
    let (status, body) = h
        .post("/chat", &chat_body("alpha", "move the hosting", &json!([])))
        .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["drafts"].as_array().map(Vec::len), Some(1));
    assert_eq!(body["questions"][0]["question"], "When is it due?");

    h.anthropic.queue(anthropic_mock::Reply::Text(
        json!({"reply": "I drafted a task.", "tickets": [ticket], "remove": []}).to_string(),
    ));
    let (status, body) = h
        .post("/chat", &chat_body("alpha", "move the hosting", &json!([])))
        .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["questions"], json!([]));
}

#[tokio::test]
async fn an_empty_reply_fails_the_turn_instead_of_breaking_every_later_one() {
    let h = start().await;
    h.anthropic.queue(anthropic_mock::Reply::Text(
        json!({"reply": "  ", "tickets": [], "remove": [],
            "questions": [{"question": "Which part?", "options": ["a", "b"], "multi_select": false}]})
            .to_string(),
    ));
    let (status, body) = h
        .post("/chat", &chat_body("alpha", "plan the work", &json!([])))
        .await;
    assert_eq!(status, 502, "{body}");
}

#[tokio::test]
async fn questions_that_are_all_dropped_with_no_draft_fail_the_turn_instead_of_a_dead_end() {
    let h = start().await;
    h.anthropic.queue(anthropic_mock::Reply::Text(
        json!({"reply": "I have a few questions first.", "tickets": [], "remove": [],
            "questions": [{"question": " ", "options": [], "multi_select": false},
                          {"question": "\u{200B}", "options": ["a", "b"], "multi_select": false}]})
        .to_string(),
    ));
    let (status, body) = h
        .post("/chat", &chat_body("alpha", "plan the work", &json!([])))
        .await;
    assert_eq!(status, 502, "{body}");
}

#[tokio::test]
async fn a_new_ticket_with_nothing_in_it_fails_the_turn_instead_of_showing_an_empty_card() {
    let h = start().await;
    h.anthropic.queue(model_answer(
        "I drafted a spike.",
        &json!([{"id": "new", "ticket_type": "task", "title": "Review the README", "fields": []}]),
    ));

    let (status, body) = h
        .post(
            "/chat",
            &chat_body("alpha", "review the README", &json!([])),
        )
        .await;

    assert_eq!(status, 502);
    // The person is told what to do, and the reply that claimed a draft is not passed on.
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .contains("send your message again")
    );
    assert!(body.get("reply").is_none());
}

#[tokio::test]
async fn every_product_can_get_a_spike_draft() {
    let h = start().await;
    let (status, body) = h
        .post(
            "/chat",
            &chat_body("beta", "please investigate options", &json!([])),
        )
        .await;
    assert_eq!(status, 200);
    // The mock answers a spike for "investigate"; no product holds a ticket type back.
    assert_eq!(body["drafts"][0]["ticket_type"], "spike", "{body}");
}

#[tokio::test]
async fn an_unknown_product_and_a_broken_conversation_are_rejected_before_any_call() {
    let h = start().await;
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
    let h = start().await;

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
    let h = start_connected().await;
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

    // Epics are per board: beta's list is FDP's.
    let (_, beta) = h.get("/products/beta/epics").await;
    assert_eq!(beta["items"][0]["key"], "FDP-1");
}

#[tokio::test]
async fn a_product_with_several_boards_offers_the_epics_of_all_of_them_each_naming_its_board() {
    let h = start_connected().await;

    let (status, all) = h.get("/products/gamma/epics").await;

    assert_eq!(status, 200, "{all}");
    let listed: Vec<(&str, &str)> = all["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            (
                e["key"].as_str().unwrap(),
                e["project_key"].as_str().unwrap(),
            )
        })
        .collect();
    // Ordered by summary, then key, across both boards; the closed epics of both are left out.
    assert_eq!(
        listed,
        [
            ("IMG-1", "IMG"),
            ("IMPL-1", "IMPL"),
            ("IMG-2", "IMG"),
            ("IMPL-2", "IMPL")
        ]
    );
}

#[tokio::test]
async fn a_product_with_several_boards_lists_no_epics_when_its_boards_cannot_be_read() {
    // A list without one board's epics would pass for the complete one, so none is offered.
    let h = start_connected().await;
    h.jira.revoke_all();

    let (status, body) = h.get("/products/gamma/epics").await;

    assert_eq!(status, 412, "{body}");
    assert!(body.get("items").is_none(), "{body}");
}

#[tokio::test]
async fn one_board_that_cannot_be_read_fails_the_list_for_the_whole_product() {
    // The rule is "one failing board fails the list", not "all of them": a list without IMPL's
    // epics would pass for the complete one, so IMG's epics are not offered on their own.
    let h = start_connected().await;
    h.jira.hide_project("IMPL");

    let (status, body) = h.get("/products/gamma/epics").await;

    assert_ne!(status, 200, "{body}");
    assert!(body.get("items").is_none(), "{body}");
}

#[tokio::test]
async fn a_product_on_another_board_is_not_affected_by_a_board_being_hidden() {
    let h = start_connected().await;
    h.jira.hide_project("IMPL");

    // `beta` writes to FDP only.
    let (status, body) = h.get("/products/beta/epics").await;

    assert_eq!(status, 200, "{body}");
}

#[tokio::test]
async fn the_epic_chosen_decides_which_board_the_ticket_is_created_in() {
    let h = start_connected().await;

    let (first, _) = create_in(&h, "gamma", &complete_task(), Some("IMG-2"), "in-img").await;
    let (second, _) = create_in(&h, "gamma", &complete_task(), Some("IMPL-2"), "in-impl").await;

    assert_eq!((first, second), (200, 200));
    let issues = h.jira.issues();
    assert_eq!(
        issues
            .iter()
            .map(|issue| (issue.project.as_str(), issue.parent.as_deref()))
            .collect::<Vec<_>>(),
        [("IMG", Some("IMG-2")), ("IMPL", Some("IMPL-2"))]
    );
}

#[tokio::test]
async fn every_ticket_type_is_taken_by_every_board_with_jiras_own_name_for_it() {
    let h = start_connected().await;
    for (ticket_type, jira_name) in [
        ("spike", "Spike"),
        ("task", "Task"),
        ("story", "Story"),
        ("bug", "Bug"),
    ] {
        for (epic, board) in [("IMG-1", "IMG"), ("IMPL-1", "IMPL")] {
            let mut draft = complete_task();
            draft["ticket_type"] = json!(ticket_type);

            let (status, body) = h
                .post(
                    "/tickets/preview",
                    &json!({"product_id": "gamma", "draft": draft, "epic_key": epic}),
                )
                .await;

            assert_eq!(status, 200, "{body}");
            assert_eq!(body["issue_type"], jira_name, "{body}");
            assert_eq!(body["project_key"], board, "{body}");
        }
    }
}

#[tokio::test]
async fn every_ticket_type_can_be_created_on_every_board() {
    // The preview never reaches Jira, so this is what shows a board takes each of the four types.
    let h = start_connected().await;
    for (ticket_type, jira_name) in [
        (TicketType::Spike, "Spike"),
        (TicketType::Task, "Task"),
        (TicketType::Story, "Story"),
        (TicketType::Bug, "Bug"),
    ] {
        for (epic, board) in [("IMG-1", "IMG"), ("IMPL-1", "IMPL")] {
            let draft = complete_draft(ticket_type);

            let (status, body) = create_in(
                &h,
                "gamma",
                &draft,
                Some(epic),
                &format!("{jira_name}-{board}"),
            )
            .await;

            assert_eq!(status, 200, "{jira_name} on {board}: {body}");
            assert!(
                body["key"].as_str().unwrap().starts_with(board),
                "{jira_name} on {board}: {body}"
            );
        }
    }
}

#[tokio::test]
async fn the_preview_names_the_board_only_when_the_product_has_one_or_an_epic_is_chosen() {
    let h = start_connected().await;
    let preview = |product: &'static str, epic: Option<&'static str>| {
        let h = &h;
        async move {
            h.post(
                "/tickets/preview",
                &json!({"product_id": product, "draft": complete_task(), "epic_key": epic}),
            )
            .await
            .1
        }
    };

    assert_eq!(preview("alpha", None).await["project_key"], "IMPL");
    assert_eq!(preview("gamma", None).await["project_key"], Value::Null);
    assert_eq!(preview("gamma", Some("IMG-1")).await["project_key"], "IMG");
}

#[tokio::test]
async fn an_epic_is_suggested_and_only_ever_one_that_exists() {
    use anthropic_mock::Reply;
    let h = start_connected().await;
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
async fn a_draft_that_holds_personal_data_gets_no_epic_suggestion_and_is_not_sent_to_the_model() {
    let h = start_connected().await;
    let mut typed_in = complete_task();
    typed_in["fields"][0]["text"] = json!("Ask jan@example.org to check the count.");

    let (status, suggestion) = h
        .post("/products/alpha/epics/suggest", &json!({"draft": typed_in}))
        .await;

    assert_eq!(status, 200, "{suggestion}");
    assert_eq!(suggestion["epic"], Value::Null);
    assert!(h.anthropic.requests().is_empty());

    // The same draft without the address is suggested for as usual.
    let (_, clean) = h
        .post(
            "/products/alpha/epics/suggest",
            &json!({"draft": complete_task()}),
        )
        .await;
    assert_eq!(clean["epic"]["key"], "IMPL-1");
    assert_eq!(h.anthropic.requests().len(), 1);
}

#[tokio::test]
async fn a_ready_ticket_is_created_in_jira_as_the_product_owner_under_the_chosen_epic() {
    let h = start_connected().await;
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
async fn a_draft_flagged_to_be_refined_gets_the_label_and_an_unflagged_one_does_not() {
    let h = start_connected().await;
    let mut flagged = complete_task();
    flagged["to_be_refined"] = json!(true);

    let (status, _) = create(&h, &flagged, Some("IMPL-2"), "flagged").await;
    assert_eq!(status, 200);
    // No `to_be_refined` at all, as a draft from before the flag existed.
    let (status, _) = create(&h, &complete_task(), Some("IMPL-2"), "plain").await;
    assert_eq!(status, 200);

    let issues = h.jira.issues();
    assert_eq!(issues[0].labels, ["po-box", "ToBeRefined"]);
    assert_eq!(issues[1].labels, ["po-box"]);
}

#[tokio::test]
async fn retrying_a_failed_create_of_a_flagged_draft_labels_the_issue_once() {
    let h = start_connected().await;
    let mut flagged = complete_task();
    flagged["to_be_refined"] = json!(true);

    h.jira.fail_create_with(Some(503));
    let (down, _) = create(&h, &flagged, Some("IMPL-1"), "retry").await;
    assert_eq!(down, 502);
    assert!(h.jira.issues().is_empty());

    h.jira.fail_create_with(None);
    let (retry, _) = create(&h, &flagged, Some("IMPL-1"), "retry").await;
    assert_eq!(retry, 200);

    let issues = h.jira.issues();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].labels, ["po-box", "ToBeRefined"]);
}

#[tokio::test]
async fn creating_twice_with_the_same_key_makes_one_ticket() {
    let h = start_connected().await;
    let (_, first) = create(&h, &complete_task(), Some("IMPL-1"), "same").await;
    let (_, again) = create(&h, &complete_task(), Some("IMPL-1"), "same").await;
    let (_, other) = create(&h, &complete_task(), Some("IMPL-1"), "different").await;

    assert_eq!(first["key"], again["key"]);
    assert_ne!(first["key"], other["key"]);
    assert_eq!(h.jira.issues().len(), 2);
}

async fn create_with_usage(h: &Harness, key: &str, usage: &Value) -> (u16, Value) {
    h.post(
        "/tickets",
        &json!({
            "product_id": "alpha",
            "draft": complete_task(),
            "epic_key": "IMPL-2",
            "idempotency_key": key,
            "usage": usage,
        }),
    )
    .await
}

#[tokio::test]
async fn a_chat_turn_and_an_epic_suggestion_each_report_what_they_cost_in_tokens() {
    let h = start_connected().await;

    let (_, turn) = h
        .post(
            "/chat",
            &chat_body("alpha", "There is a bug in the dataset count", &json!([])),
        )
        .await;
    let (_, suggestion) = h
        .post(
            "/products/alpha/epics/suggest",
            &json!({"draft": complete_task()}),
        )
        .await;

    // The mock model reports the same counts for every call.
    for usage in [&turn["usage"], &suggestion["usage"]] {
        assert_eq!(usage["input_tokens"], 1_200);
        assert_eq!(usage["output_tokens"], 300);
        assert_eq!(usage["cache_creation_input_tokens"], 0);
        assert_eq!(usage["cache_read_input_tokens"], 0);
    }
}

#[tokio::test]
async fn an_epic_suggestion_that_never_reached_the_model_reports_no_tokens() {
    let h = start_connected().await;
    let mut typed_in = complete_task();
    typed_in["fields"][0]["text"] = json!("Ask jan@example.org to check the count.");

    let (_, suggestion) = h
        .post("/products/alpha/epics/suggest", &json!({"draft": typed_in}))
        .await;

    assert_eq!(suggestion["usage"]["input_tokens"], 0);
    assert_eq!(suggestion["usage"]["output_tokens"], 0);
}

#[tokio::test]
async fn a_created_ticket_is_logged_with_who_made_it_where_and_what_it_cost() {
    let h = start_connected().await;
    let usage = json!({
        "input_tokens": 2_400,
        "output_tokens": 600,
        "cache_creation_input_tokens": 100,
        "cache_read_input_tokens": 9_000,
    });

    let (status, created) = create_with_usage(&h, "attempt-1", &usage).await;

    assert_eq!(status, 200, "{created}");
    let logged = h.ticket_log.entries();
    assert_eq!(logged.len(), 1);
    let entry = &logged[0];
    assert_eq!(entry.account_id, OWNER_ACCOUNT);
    // Made just now: within the last minute, by the server's own clock.
    assert!(
        po_box_server::clock::now().abs_diff(entry.at) < 60,
        "logged at {}",
        entry.at
    );
    assert_eq!(entry.idempotency_key, "attempt-1");
    assert_eq!(entry.product_id, "alpha");
    assert_eq!(entry.project_key, "IMPL");
    assert_eq!(entry.issue_type, "Task");
    assert_eq!(entry.jira_key, created["key"]);
    assert_eq!(
        entry.usage,
        Some(TokenUsage {
            input_tokens: 2_400,
            output_tokens: 600,
            cache_write_tokens: 100,
            cache_read_tokens: 9_000,
        })
    );
}

#[tokio::test]
async fn the_log_holds_nothing_the_person_wrote() {
    let h = start_connected().await;

    create_with_usage(&h, "attempt-1", &json!({"input_tokens": 1})).await;

    // The draft's title and text are in Jira; the log's entry is a handful of identifiers.
    let entry = format!("{:?}", h.ticket_log.entries());
    assert!(!entry.contains("Move the catalogue"));
    assert!(!entry.contains("Agree the approach"));
}

#[tokio::test]
async fn a_ticket_created_without_token_counts_is_logged_without_them() {
    let h = start_connected().await;

    let (status, _) = create(&h, &complete_task(), Some("IMPL-2"), "attempt-1").await;

    assert_eq!(status, 200);
    assert_eq!(h.ticket_log.entries()[0].usage, None);
}

#[tokio::test]
async fn a_repeat_of_a_create_is_logged_once() {
    let h = start_connected().await;

    create(&h, &complete_task(), Some("IMPL-2"), "same").await;
    create(&h, &complete_task(), Some("IMPL-2"), "same").await;

    assert_eq!(h.ticket_log.entries().len(), 1);
}

#[tokio::test]
async fn a_key_the_log_already_knows_gets_its_ticket_back_and_creates_nothing_in_jira() {
    // What a restart looks like: the server forgot the attempt, the log did not.
    let h = start_connected().await;
    h.ticket_log
        .record(LoggedTicket {
            at: po_box_server::clock::now(),
            account_id: OWNER_ACCOUNT.to_owned(),
            idempotency_key: "before-the-restart".to_owned(),
            product_id: "alpha".to_owned(),
            project_key: "IMPL".to_owned(),
            issue_type: "Task".to_owned(),
            jira_key: "IMPL-7".to_owned(),
            usage: None,
        })
        .await
        .unwrap();

    let (status, again) = create(&h, &complete_task(), Some("IMPL-2"), "before-the-restart").await;

    assert_eq!(status, 200, "{again}");
    assert_eq!(again["key"], "IMPL-7");
    assert!(again["url"].as_str().unwrap().ends_with("/browse/IMPL-7"));
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn another_accounts_key_is_not_a_repeat() {
    let h = start_connected().await;
    h.ticket_log
        .record(LoggedTicket {
            at: po_box_server::clock::now(),
            account_id: OTHER_ACCOUNT.to_owned(),
            idempotency_key: "shared-key".to_owned(),
            product_id: "alpha".to_owned(),
            project_key: "IMPL".to_owned(),
            issue_type: "Task".to_owned(),
            jira_key: "IMPL-7".to_owned(),
            usage: None,
        })
        .await
        .unwrap();

    let (status, created) = create(&h, &complete_task(), Some("IMPL-2"), "shared-key").await;

    assert_eq!(status, 200, "{created}");
    assert_ne!(created["key"], "IMPL-7");
    assert_eq!(h.jira.issues().len(), 1);
}

#[tokio::test]
async fn nothing_is_created_while_the_log_cannot_say_whether_the_ticket_exists() {
    let h = start_connected().await;
    h.ticket_log.fail_reads(true);

    let (status, body) = create(&h, &complete_task(), Some("IMPL-2"), "attempt-1").await;

    assert_eq!(status, 500, "{body}");
    assert!(h.jira.issues().is_empty());
    // Back up, the same attempt goes through.
    h.ticket_log.fail_reads(false);
    let (retry, _) = create(&h, &complete_task(), Some("IMPL-2"), "attempt-1").await;
    assert_eq!(retry, 200);
    assert_eq!(h.jira.issues().len(), 1);
}

#[tokio::test]
async fn a_request_dropped_while_its_ticket_is_being_logged_still_ends_with_one_ticket_and_one_log_entry()
 {
    let h = start_connected().await;
    // The database is slow to answer, so the client gives up with the ticket made in Jira but not
    // yet logged: the connection closes and the server drops the request.
    h.ticket_log.hold_writes(true);
    let gave_up = tokio::time::timeout(
        std::time::Duration::from_millis(300),
        create(&h, &complete_task(), Some("IMPL-2"), "attempt-1"),
    )
    .await;
    assert!(
        gave_up.is_err(),
        "the create should still be waiting for the log"
    );
    assert_eq!(h.jira.issues().len(), 1);

    // The database answers after all, and the client retries with the same key.
    h.ticket_log.hold_writes(false);
    let (status, again) = create(&h, &complete_task(), Some("IMPL-2"), "attempt-1").await;

    assert_eq!(status, 200, "{again}");
    assert_eq!(h.jira.issues().len(), 1, "the retry made a second ticket");
    let logged = h.ticket_log.entries();
    assert_eq!(logged.len(), 1);
    assert_eq!(logged[0].jira_key, again["key"].as_str().unwrap());
}

#[tokio::test]
async fn a_ticket_that_could_not_be_logged_is_still_returned_so_it_is_not_made_twice() {
    let h = start_connected().await;
    h.ticket_log.fail_writes(true);

    let (status, created) = create(&h, &complete_task(), Some("IMPL-2"), "attempt-1").await;

    assert_eq!(status, 200, "{created}");
    assert_eq!(h.jira.issues().len(), 1);
    assert!(h.ticket_log.entries().is_empty());
    // The same attempt again is still answered from what the server remembers.
    let (_, again) = create(&h, &complete_task(), Some("IMPL-2"), "attempt-1").await;
    assert_eq!(again["key"], created["key"]);
    assert_eq!(h.jira.issues().len(), 1);
}

#[tokio::test]
async fn token_counts_that_cannot_be_real_are_refused_and_nothing_is_created() {
    let h = start_connected().await;

    let (status, body) =
        create_with_usage(&h, "attempt-1", &json!({"input_tokens": 1_000_000_001_u64})).await;

    assert_eq!(status, 422, "{body}");
    assert!(h.jira.issues().is_empty());
    assert!(h.ticket_log.entries().is_empty());
}

#[tokio::test]
async fn token_counts_below_zero_are_not_accepted() {
    let h = start_connected().await;

    let (status, _) = create_with_usage(&h, "attempt-1", &json!({"input_tokens": -5})).await;

    // Refused as input that does not fit what the field holds, not as a failure of the server.
    assert_eq!(status, 422);
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn a_draft_that_still_says_tbc_is_not_created() {
    let h = start_connected().await;
    let mut draft = complete_task();
    draft["fields"][0]["text"] = json!("TBC: who needs this");
    let (status, body) = create(&h, &draft, Some("IMPL-1"), "k").await;

    assert_eq!(status, 422);
    assert!(body["error"].as_str().unwrap().contains("TBC"));
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn no_epic_or_a_closed_or_foreign_one_blocks_creation() {
    let h = start_connected().await;
    for epic in [None, Some("IMPL-3"), Some("FDP-1"), Some("IMPL-404")] {
        let (status, body) = create(&h, &complete_task(), epic, &format!("k-{epic:?}")).await;
        assert_eq!(status, 422, "{epic:?}: {body}");
    }
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn the_preview_lists_what_is_missing_without_creating_anything() {
    let h = start_connected().await;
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
async fn the_preview_lists_the_labels_the_issue_will_carry() {
    let h = start_connected().await;
    let mut flagged = complete_task();
    flagged["to_be_refined"] = json!(true);

    let mut labels = Vec::new();
    for draft in [complete_task(), flagged] {
        let (_, preview) = h
            .post(
                "/tickets/preview",
                &json!({"product_id": "alpha", "draft": draft, "epic_key": "IMPL-1"}),
            )
            .await;
        labels.push(preview["labels"].clone());
    }

    assert_eq!(labels[0], json!(["po-box"]));
    assert_eq!(labels[1], json!(["po-box", "ToBeRefined"]));
    assert!(h.jira.issues().is_empty());
}

/// A complete user story, with the given affected repositories.
fn story(repositories: &[&str]) -> Value {
    json!({
        "id": "draft-2", "ticket_type": "story", "title": "See my draft records",
        "fields": [
            {"key": "story", "text": "As a steward, I want to see my drafts, so that I know what to finish.", "items": []},
            {"key": "context", "text": "Stewards lose track of unfinished records.", "items": []},
            {"key": "affected_repositories", "text": "", "items": repositories},
            {"key": "acceptance_criteria", "text": "", "items": ["Given a draft, when I open the list, then it is shown"]},
            {"key": "dependencies", "text": "", "items": ["N/A"]},
            {"key": "out_of_scope", "text": "", "items": ["Nothing else"]},
        ],
    })
}

#[tokio::test]
async fn a_story_cannot_be_created_without_its_affected_repositories() {
    let h = start_connected().await;

    let (status, body) = create(&h, &story(&[]), Some("IMPL-1"), "k-story").await;

    assert_eq!(status, 422);
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .contains("Affected Repositories is empty")
    );
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn a_story_with_affected_repositories_reaches_jira_with_them_listed_under_their_label() {
    let h = start_connected().await;

    let (status, _) = create(&h, &story(&["acme/alpha"]), Some("IMPL-1"), "k-story").await;

    assert_eq!(status, 200);
    let description = h.jira.issues()[0].description.to_string();
    assert!(description.contains("Affected Repositories"));
    assert!(description.contains("acme/alpha"));
}

#[tokio::test]
async fn a_story_in_a_project_may_name_any_of_its_repositories_and_reaches_jira_with_them() {
    let h = start_connected().await;

    let (status, body) = create_in(
        &h,
        "gamma",
        &story(&["acme/gamma-web", "acme/gamma-api"]),
        Some("IMPL-1"),
        "k-project-story",
    )
    .await;

    assert_eq!(status, 200, "{body}");
    let description = h.jira.issues()[0].description.to_string();
    assert!(description.contains("acme/gamma-web"));
    assert!(description.contains("acme/gamma-api"));
}

#[tokio::test]
async fn a_story_naming_a_repository_that_is_not_the_projects_is_refused_and_nothing_is_created() {
    let h = start_connected().await;

    // `acme/alpha` is another product's repository, not one of gamma's.
    let (status, body) = create_in(
        &h,
        "gamma",
        &story(&["acme/gamma-web", "acme/alpha"]),
        Some("IMPL-1"),
        "k-foreign",
    )
    .await;

    assert_eq!(status, 422);
    let error = body["error"].as_str().unwrap();
    assert!(error.contains("\"acme/alpha\""), "{error}");
    assert!(error.contains("acme/gamma-web, acme/gamma-api"), "{error}");
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn the_drafts_overview_says_a_story_with_a_foreign_repository_is_not_ready() {
    let h = start_connected().await;

    let (status, body) = h
        .post(
            "/drafts/check",
            &json!({"product_id": "gamma", "drafts": [story(&["acme/alpha"])]}),
        )
        .await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(body["drafts"][0]["ready"], false);
    assert!(
        body["drafts"][0]["problems"][0]
            .as_str()
            .unwrap()
            .contains("acme/alpha")
    );
}

#[tokio::test]
async fn products_lists_projects_first_each_with_its_kind_and_every_jira_board() {
    let h = start().await;

    let (status, body) = h.get("/products").await;

    assert_eq!(status, 200);
    let listed: Vec<(&str, &str, Vec<&str>)> = body
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            (
                p["id"].as_str().unwrap(),
                p["kind"].as_str().unwrap(),
                p["boards"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|board| board.as_str().unwrap())
                    .collect(),
            )
        })
        .collect();
    assert_eq!(
        listed,
        [
            ("gamma", "project", vec!["IMPL", "IMG"]),
            ("alpha", "product", vec!["IMPL"]),
            ("beta", "product", vec!["FDP"])
        ]
    );
    // What a ticket points at is the project; its repositories are not listed as products.
    assert!(listed.iter().all(|(id, ..)| *id != "web" && *id != "api"));
}

#[tokio::test]
async fn a_projects_chat_names_its_repositories_and_reads_each_repository() {
    let h = start().await;
    h.github
        .put("acme/gamma-web/README.md", "Gamma web readme.");
    h.github
        .put("acme/gamma-api/README.md", "Gamma api readme.");

    // A message waits for the texts to be built, so no preparing is needed first.
    h.post("/chat", &chat_body("gamma", "a task please", &json!([])))
        .await;

    let system = system_prompt(&h);
    assert!(system.contains("- acme/gamma-web: The gamma web interface."));
    assert!(system.contains("Gamma web readme."));
    assert!(system.contains("Gamma api readme."));
}

#[tokio::test]
async fn a_repository_that_is_not_read_is_never_fetched_but_a_story_may_still_name_it() {
    let h = start_connected().await;
    h.github
        .put("acme/gamma-web/README.md", "Gamma web readme.");
    h.github
        .put("acme/gamma-api/README.md", "Gamma api readme.");
    h.github
        .put("acme/gamma-private/README.md", "SECRET private readme.");

    h.post("/chat", &chat_body("gamma", "a task please", &json!([])))
        .await;
    let (status, _) = create_in(
        &h,
        "gamma",
        &story(&["acme/gamma-private"]),
        Some("IMPL-1"),
        "k-private",
    )
    .await;

    // GitHub was never asked about it, so nothing of it can be in the prompt; the prompt does say
    // it exists, because a story may be about it.
    assert!(
        h.github
            .requests()
            .iter()
            .all(|r| !r.contains("gamma-private"))
    );
    let system = system_prompt(&h);
    assert!(system.contains("- acme/gamma-private: The gamma private repository."));
    assert!(!system.contains("SECRET"));
    assert_eq!(status, 200);
}

#[tokio::test]
async fn preparing_or_chatting_for_a_repository_of_a_project_is_a_404_because_only_the_project_is_a_product()
 {
    let h = start().await;

    let (prepare_status, _) = h.post("/products/web/context/prepare", &json!({})).await;
    let (chat_status, _) = h
        .post("/chat", &chat_body("web", "a task please", &json!([])))
        .await;

    assert_eq!((prepare_status, chat_status), (404, 404));
}

#[tokio::test]
async fn the_story_template_is_served_with_the_affected_repositories_field() {
    let h = start_connected().await;
    let (status, templates) = h.get("/templates").await;

    assert_eq!(status, 200);
    let story = templates
        .as_array()
        .and_then(|all| all.iter().find(|t| t["ticket_type"] == "story"))
        .expect("a story template");
    let field = story["fields"]
        .as_array()
        .and_then(|fields| fields.iter().find(|f| f["key"] == "affected_repositories"))
        .expect("the field");
    assert_eq!(field["label"], "Affected Repositories");
    assert_eq!(field["kind"], "list");
    assert_eq!(field["optional"], false);
}

#[tokio::test]
async fn the_difficulty_matrix_is_served_from_the_fewest_points_to_the_most() {
    let h = start_connected().await;
    let (status, levels) = h.get("/difficulty-matrix").await;

    assert_eq!(status, 200);
    assert_eq!(
        levels,
        json!([
            {"points": 1, "effort": "2 hours"},
            {"points": 2, "effort": "4 hours"},
            {"points": 3, "effort": "1 day"},
            {"points": 5, "effort": "2 days"},
            {"points": 7, "effort": "4 days"},
        ])
    );
}

#[tokio::test]
async fn a_story_the_assistant_drafts_has_suggested_points_with_a_reason_and_other_types_have_none()
{
    let h = start().await;

    let (status, story) = h
        .post(
            "/chat",
            &chat_body("alpha", "A user story about my drafts", &json!([])),
        )
        .await;
    assert_eq!(status, 200, "{story}");
    assert_eq!(story["drafts"][0]["ticket_type"], "story");
    assert_eq!(
        story["drafts"][0]["story_points"],
        json!({"value": 5, "reason": "It touches the list page and the record store."})
    );

    let (_, bug) = h
        .post(
            "/chat",
            &chat_body("alpha", "There is a bug in the dataset count", &json!([])),
        )
        .await;
    assert_eq!(bug["drafts"][0]["ticket_type"], "bug");
    assert!(bug["drafts"][0]["story_points"].is_null());

    // The assistant was told the matrix from the configuration, not from a list in the code.
    let system = system_prompt(&h);
    assert!(system.contains("- 1 point: 2 hours\n- 2 points: 4 hours\n- 3 points: 1 day\n"));
    assert!(system.contains("- 7 points: 4 days"));
}

/// A complete story for `alpha` with story points that came with the given `reason`.
fn story_with_points(value: u32, reason: Option<&str>) -> Value {
    let mut draft = story(&["acme/alpha"]);
    draft["story_points"] = json!({"value": value, "reason": reason});
    draft
}

#[tokio::test]
async fn a_story_with_points_reaches_jira_in_the_configured_field_and_nothing_else_gets_any() {
    let h = start_connected().await;

    let (status, _) = create(&h, &story_with_points(3, None), Some("IMPL-1"), "story").await;
    assert_eq!(status, 200);
    // A client that sends points with a task anyway: they never reach Jira.
    let mut task = complete_task();
    task["story_points"] = json!({"value": 3, "reason": null});
    let (status, _) = create(&h, &task, Some("IMPL-1"), "task").await;
    assert_eq!(status, 200);
    // A story that has none.
    let (status, _) = create(&h, &story(&["acme/alpha"]), Some("IMPL-1"), "plain").await;
    assert_eq!(status, 200);

    let issues = h.jira.issues();
    assert_eq!(issues.len(), 3);
    assert_eq!(issues[0].issue_type, "Story");
    assert_eq!(
        issues[0].custom_fields.get(STORY_POINTS_FIELD),
        Some(&json!(3))
    );
    assert_eq!(issues[0].custom_fields.len(), 1);
    assert!(issues[1].custom_fields.is_empty(), "a task has no points");
    assert!(issues[2].custom_fields.is_empty(), "no points were chosen");
}

#[tokio::test]
async fn story_points_outside_the_matrix_are_refused_and_named_and_nothing_is_created() {
    let h = start_connected().await;
    let draft = story_with_points(4, None);

    let (status, body) = create(&h, &draft, Some("IMPL-1"), "k-points").await;
    assert_eq!(status, 422);
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .contains("4 story points is not a value of the difficulty matrix")
    );
    assert!(h.jira.issues().is_empty());

    // The same rule is shown before anyone presses create, by both checks.
    let (_, preview) = h
        .post(
            "/tickets/preview",
            &json!({"product_id": "alpha", "draft": draft, "epic_key": "IMPL-1"}),
        )
        .await;
    assert_eq!(preview["ready"], false);
    assert!(preview["problems"].to_string().contains("4 story points"));
    let (_, checks) = h
        .post(
            "/drafts/check",
            &json!({"product_id": "alpha", "drafts": [draft]}),
        )
        .await;
    assert!(
        checks["drafts"][0]["problems"]
            .to_string()
            .contains("4 story points")
    );
}

#[tokio::test]
async fn the_preview_says_which_story_points_the_issue_will_carry() {
    let h = start_connected().await;
    let mut points = Vec::new();
    for draft in [
        story_with_points(7, None),
        story(&["acme/alpha"]),
        complete_task(),
    ] {
        let (_, preview) = h
            .post(
                "/tickets/preview",
                &json!({"product_id": "alpha", "draft": draft, "epic_key": "IMPL-1"}),
            )
            .await;
        points.push(preview["story_points"].clone());
    }

    assert_eq!(points, [json!(7), Value::Null, Value::Null]);
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn jira_being_down_is_a_502_and_a_failed_attempt_can_be_retried_with_the_same_key() {
    let h = start_connected().await;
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
    let h = start_connected().await;
    let (status, _) = create(&h, &complete_task(), Some("IMPL-1"), "   ").await;
    assert_eq!(status, 422);
}

#[tokio::test]
async fn a_message_that_looks_like_personal_data_is_held_back_before_the_model_sees_it() {
    let h = start().await;
    let body = chat_body(
        "alpha",
        "Patient jan@example.org has a wrong count, call 06-12345678",
        &json!([]),
    );

    let (status, held) = h.post("/chat", &body).await;

    assert_eq!(status, 409, "{held}");
    assert_eq!(held["kinds"], json!(["email", "phone"]));
    assert_eq!(held["in_message"], json!(true));
    assert_eq!(held["draft_ids"], json!([]));
    // The text itself is never echoed back, and nothing reached the assistant.
    assert!(!held.to_string().contains("jan@example.org"));
    assert!(h.anthropic.requests().is_empty());
}

#[tokio::test]
async fn confirming_sends_the_held_message_and_only_the_newest_message_is_checked() {
    let h = start().await;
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

#[tokio::test]
async fn a_hand_edited_draft_reaches_the_model_exactly_as_it_now_reads() {
    let h = start().await;
    let mut edited = complete_task();
    edited["title"] = json!("Move the catalogue to the new host");
    edited["fields"][0]["text"] = json!("Needed before the March release.");

    let (status, _) = h
        .post(
            "/chat",
            &chat_body("alpha", "also add a note", &json!([edited])),
        )
        .await;

    assert_eq!(status, 200);
    let sent = &h.anthropic.requests()[0];
    let last = sent.body["messages"].as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(last.contains("Move the catalogue to the new host"));
    assert!(last.contains("Needed before the March release."));
    // The text before the edit is gone: the model works from the person's version.
    assert!(!last.contains("Needed before the release."));
}

#[tokio::test]
async fn a_draft_that_holds_personal_data_is_held_back_before_the_model_sees_it() {
    let h = start().await;
    let mut typed_in = complete_task();
    typed_in["fields"][0]["text"] = json!("Ask jan@example.org to check the count.");

    let (status, held) = h
        .post("/chat", &chat_body("alpha", "go on", &json!([typed_in])))
        .await;

    assert_eq!(status, 409, "{held}");
    assert_eq!(held["kinds"], json!(["email"]));
    assert_eq!(held["draft_ids"], json!(["draft-1"]));
    assert_eq!(held["in_message"], json!(false));
    assert!(!held.to_string().contains("jan@example.org"));
    assert!(h.anthropic.requests().is_empty());
}

#[tokio::test]
async fn only_the_drafts_that_hold_personal_data_are_named_so_the_client_can_open_them() {
    let h = start().await;
    let clean = complete_task();
    let mut first_flagged = complete_task();
    first_flagged["id"] = json!("draft-2");
    first_flagged["fields"][0]["text"] = json!("Ask jan@example.org to check the count.");
    let mut second_flagged = complete_task();
    second_flagged["id"] = json!("draft-3");
    second_flagged["fields"][1]["items"] = json!(["Call 06-12345678"]);

    let (status, held) = h
        .post(
            "/chat",
            &chat_body(
                "alpha",
                "go on",
                &json!([clean, first_flagged, second_flagged]),
            ),
        )
        .await;

    assert_eq!(status, 409, "{held}");
    // Named in the order they were sent, and the clean draft is not among them.
    assert_eq!(held["draft_ids"], json!(["draft-2", "draft-3"]));
    assert_eq!(held["kinds"], json!(["email", "phone"]));
}

#[tokio::test]
async fn personal_data_in_both_the_message_and_a_draft_is_reported_for_both() {
    let h = start().await;
    let mut typed_in = complete_task();
    typed_in["fields"][0]["text"] = json!("Ask jan@example.org to check the count.");

    let (status, held) = h
        .post(
            "/chat",
            &chat_body("alpha", "call 06-12345678", &json!([typed_in])),
        )
        .await;

    assert_eq!(status, 409, "{held}");
    assert_eq!(held["kinds"], json!(["email", "phone"]));
    assert_eq!(held["in_message"], json!(true));
    assert_eq!(held["draft_ids"], json!(["draft-1"]));
    assert!(h.anthropic.requests().is_empty());
}

#[tokio::test]
async fn confirming_sends_drafts_that_hold_personal_data_anyway() {
    let h = start().await;
    let mut typed_in = complete_task();
    typed_in["fields"][0]["text"] = json!("Ask jan@example.org to check the count.");
    let mut body = chat_body("alpha", "go on", &json!([typed_in]));
    body["acknowledge_personal_data"] = json!(true);

    let (status, _) = h.post("/chat", &body).await;

    assert_eq!(status, 200);
    assert_eq!(h.anthropic.requests().len(), 1);
}

// --- Signing in to Atlassian ------------------------------------------------------------------

#[tokio::test]
async fn nothing_that_needs_jira_works_before_signing_in_to_atlassian() {
    let h = start().await;

    let (connection, body) = h.get("/jira/connection").await;
    assert_eq!(
        (connection, body["connected"].clone(), body["name"].clone()),
        (200, json!(false), Value::Null)
    );

    let (epics, _) = h.get("/products/alpha/epics").await;
    let (suggest, _) = h
        .post(
            "/products/alpha/epics/suggest",
            &json!({"draft": complete_task()}),
        )
        .await;
    let (preview, _) = h
        .post(
            "/tickets/preview",
            &json!({"product_id": "alpha", "draft": complete_task(), "epic_key": "IMPL-1"}),
        )
        .await;
    let (made, body) = create(&h, &complete_task(), Some("IMPL-1"), "k").await;

    // 412: the call needs the person's own Atlassian sign-in first, and says so.
    assert_eq!([epics, suggest, preview, made], [412; 4]);
    assert!(body["error"].as_str().unwrap().contains("Atlassian"));
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn signing_in_sends_the_browser_back_where_it_came_from_and_names_the_person() {
    let h = start().await;
    let back = h.connect("/products/alpha").await;

    assert_eq!(back, format!("{CLIENT_URL}/products/alpha?jira=connected"));
    let (_, connection) = h.get("/jira/connection").await;
    assert_eq!(connection, json!({"connected": true, "name": OWNER_NAME}));
}

#[tokio::test]
async fn the_address_sent_to_asks_for_the_right_things_and_never_carries_the_secret() {
    let h = start().await;
    let url = url::Url::parse(&h.login_redirect("/products/alpha").await).unwrap();
    let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();

    assert_eq!(url.path(), "/authorize");
    assert_eq!(query["audience"], "api.atlassian.com");
    assert_eq!(query["response_type"], "code");
    assert_eq!(query["prompt"], "consent");
    assert_eq!(
        query["scope"],
        "read:jira-work write:jira-work read:jira-user offline_access"
    );
    assert!(!url.as_str().contains(CLIENT_SECRET));
}

#[tokio::test]
async fn refusing_in_atlassian_leaves_the_person_signed_out_and_says_so() {
    let h = start().await;
    h.jira.deny_consent(true);

    let back = h.connect("/products/alpha").await;

    assert_eq!(back, format!("{CLIENT_URL}/products/alpha?jira=failed"));
    let (_, connection) = h.get("/jira/connection").await;
    assert_eq!(connection["connected"], false);
}

#[tokio::test]
async fn a_callback_with_a_made_up_or_reused_state_does_nothing() {
    let h = start().await;
    let callback = format!("{}oauth/atlassian/callback", h.base);

    // Made up.
    let forged = h
        .redirect_of(&format!("{callback}?code=whatever&state=made-up"))
        .await;
    assert_eq!(forged, format!("{CLIENT_URL}/?jira=failed"));
    let (_, connection) = h.get("/jira/connection").await;
    assert_eq!(connection["connected"], false);

    // Reused: the first callback signs in, the same one again is refused even from the same
    // browser.
    let authorize = h.login_redirect("/products/alpha").await;
    let state = h.cookie("pob_login").unwrap();
    let callback_url = h.redirect_of(&authorize).await;
    assert!(
        h.redirect_of(&callback_url)
            .await
            .ends_with("jira=connected")
    );
    h.set_login_cookie(&state);
    assert!(h.redirect_of(&callback_url).await.ends_with("jira=failed"));
}

#[tokio::test]
async fn signing_in_cannot_be_used_to_send_people_somewhere_else() {
    let h = start().await;
    for bad in [
        "//evil.example",
        "https://evil.example",
        "/\\evil.example",
        "products",
    ] {
        assert_eq!(h.login_status(bad).await, 422, "{bad}");
    }
}

#[tokio::test]
async fn an_atlassian_account_without_access_to_the_site_is_told_so() {
    let h = start_with_site("https://another-site.example.net").await;

    let back = h.connect("/products/alpha").await;

    assert_eq!(back, format!("{CLIENT_URL}/products/alpha?jira=no_site"));
    let (_, connection) = h.get("/jira/connection").await;
    assert_eq!(connection["connected"], false);
}

#[tokio::test]
async fn a_short_lived_token_is_refreshed_and_the_rotating_refresh_token_keeps_working() {
    let h = start().await;
    // Every token this mock hands out is about to run out, so each use refreshes it first.
    h.jira.set_token_lifetime_secs(1);
    h.connect("/products/alpha").await;

    for attempt in 0..3 {
        let (status, body) =
            create(&h, &complete_task(), Some("IMPL-1"), &format!("k{attempt}")).await;
        assert_eq!(status, 200, "{body}");
    }

    assert!(h.jira.refresh_grants() >= 3);
    assert_eq!(h.jira.issues().len(), 3);
    let (_, connection) = h.get("/jira/connection").await;
    assert_eq!(connection["connected"], true);
}

#[tokio::test]
async fn removing_the_app_in_atlassian_signs_the_person_out_and_they_can_sign_in_again() {
    let h = start_connected().await;
    h.jira.revoke_all();

    let (status, body) = h.get("/products/alpha/epics").await;
    assert_eq!(status, 412, "{body}");
    let (_, connection) = h.get("/jira/connection").await;
    assert_eq!(connection["connected"], false);

    h.connect("/products/alpha").await;
    let (status, _) = h.get("/products/alpha/epics").await;
    assert_eq!(status, 200);
}

#[tokio::test]
async fn every_draft_is_checked_for_readiness_at_once_with_the_rule_creating_applies() {
    let h = start_connected().await;
    let mut unfinished = complete_task();
    unfinished["id"] = json!("d2");
    unfinished["fields"][0]["text"] = json!("TBC: which release");
    let mut first = complete_task();
    first["id"] = json!("d1");

    let (status, body) = h
        .post(
            "/drafts/check",
            &json!({"product_id": "alpha", "drafts": [first, unfinished]}),
        )
        .await;

    assert_eq!(status, 200);
    assert_eq!(body["drafts"][0]["id"], "d1");
    assert_eq!(body["drafts"][0]["ready"], true);
    assert_eq!(body["drafts"][1]["ready"], false);
    assert!(body["drafts"][1]["problems"].to_string().contains("TBC"));
    // Checking creates nothing and asks nothing of the model.
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn checking_drafts_refuses_an_unknown_product_and_more_drafts_than_a_conversation_holds() {
    let h = start_connected().await;
    let (unknown, _) = h
        .post(
            "/drafts/check",
            &json!({"product_id": "nope", "drafts": []}),
        )
        .await;
    assert_eq!(unknown, 404);

    let too_many: Vec<Value> = (0..=po_box_server::chat::MAX_DRAFTS)
        .map(|i| {
            let mut draft = complete_task();
            draft["id"] = json!(format!("d{i}"));
            draft
        })
        .collect();
    let (status, _) = h
        .post(
            "/drafts/check",
            &json!({"product_id": "alpha", "drafts": too_many}),
        )
        .await;
    assert_eq!(status, 422);
}

// The scripted mock's paths, driven through the real server: these break if the server's turn
// context and the mock's reading of it (`CONTEXT_MARKER`, `DRAFTS_LABEL`) drift apart.

async fn bug_draft(h: &Harness) -> Value {
    let (status, body) = h
        .post(
            "/chat",
            &chat_body("alpha", "De teller klopt niet", &json!([])),
        )
        .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["drafts"][0]["ticket_type"], "bug");
    body["drafts"].clone()
}

fn field_text<'a>(draft: &'a Value, key: &str) -> &'a str {
    draft["fields"]
        .as_array()
        .unwrap()
        .iter()
        .find(|field| field["key"] == key)
        .map_or("", |field| field["text"].as_str().unwrap_or(""))
}

#[tokio::test]
async fn the_mock_fills_in_the_unknowns_of_the_draft_the_server_sends_it() {
    let h = start().await;
    let drafts = bug_draft(&h).await;
    let (status, body) = h
        .post("/chat", &chat_body("alpha", "niet nodig", &drafts))
        .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["drafts"].as_array().map(Vec::len), Some(1));
    assert_eq!(field_text(&body["drafts"][0], "actual"), "Not needed.");
}

#[tokio::test]
async fn an_answer_to_the_environment_question_lands_in_the_environment_field_only() {
    let h = start().await;
    let drafts = bug_draft(&h).await;
    let answers =
        "My answers to your questions:\n1. In which environment do you see it?\n   Production";
    let (status, body) = h.post("/chat", &chat_body("alpha", answers, &drafts)).await;
    assert_eq!(status, 200, "{body}");
    let bug = &body["drafts"][0];
    assert_eq!(field_text(bug, "environment"), "Production");
    assert!(field_text(bug, "actual").starts_with("TBC"));
}

#[tokio::test]
async fn a_pasted_list_becomes_one_draft_per_item_and_a_removal_removes_one() {
    let h = start().await;
    let list = "1. Bug: de teller klopt niet\n2. Task: Node bijwerken";
    let (status, body) = h.post("/chat", &chat_body("alpha", list, &json!([]))).await;
    assert_eq!(status, 200, "{body}");
    let types: Vec<&str> = body["drafts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|draft| draft["ticket_type"].as_str().unwrap())
        .collect();
    assert_eq!(types, ["bug", "task"]);

    let (status, body) = h
        .post(
            "/chat",
            &chat_body("alpha", "verwijder de bug", &body["drafts"]),
        )
        .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["drafts"].as_array().map(Vec::len), Some(1));
    assert_eq!(body["drafts"][0]["ticket_type"], "task");
}
