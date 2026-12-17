//! Signing in to PO Box is signing in to Atlassian: nothing works without the session that sign-in
//! starts, the session is a cookie script cannot read, and the callback only works in the browser
//! that started the sign-in. These tests run the real session middleware, against the Atlassian
//! and Jira mock (see its crate doc for what it does and does not prove).

// A failed unwrap is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use serde_json::{Value, json};
use support::{
    CLIENT_URL, OTHER_ACCOUNT, OTHER_NAME, OWNER_ACCOUNT, OWNER_NAME, start_with_sessions,
};

const ALPHA: &str = "/products/alpha";

fn complete_task() -> Value {
    json!({
        "id": "draft-1", "ticket_type": "task", "title": "Move the catalogue to the new hosting",
        "fields": [
            {"key": "context", "text": "The work must be done before the release.", "items": []},
            {"key": "todo", "text": "", "items": ["Agree the approach", "Do the work"]},
            {"key": "dependencies", "text": "", "items": ["N/A"]},
            {"key": "out_of_scope", "text": "", "items": ["Anything else"]}
        ]
    })
}

#[tokio::test]
async fn nothing_works_without_a_session_and_nothing_is_called() {
    let h = start_with_sessions().await;
    let chat = json!({"product_id": "alpha", "messages": [{"role": "user", "content": "hi"}], "drafts": []});
    let ticket = json!({"product_id": "alpha", "draft": complete_task(), "epic_key": "IMPL-1"});

    let statuses = [
        h.get("/me").await.0,
        h.get("/products").await.0,
        h.get("/templates").await.0,
        h.get("/jira/connection").await.0,
        h.get("/products/alpha/epics").await.0,
        h.post("/chat", &chat).await.0,
        h.post("/products/alpha/context/prepare", &json!({}))
            .await
            .0,
        h.post("/tickets/preview", &ticket).await.0,
        h.post("/tickets", &ticket).await.0,
        h.logout().await,
    ];

    assert_eq!(statuses, [401; 10]);
    assert!(h.anthropic.requests().is_empty());
    // Nobody who is not signed in can make the server ask GitHub for anything.
    assert!(h.github.requests().is_empty());
    assert!(h.jira.issues().is_empty());
}

#[tokio::test]
async fn signing_in_to_atlassian_starts_a_session_for_that_person() {
    let h = start_with_sessions().await;
    assert_eq!(h.get("/me").await.0, 401);

    let back = h.connect(ALPHA).await;

    assert_eq!(back, format!("{CLIENT_URL}{ALPHA}?jira=connected"));
    assert_eq!(
        h.get("/me").await,
        (200, json!({"name": OWNER_NAME, "can_edit_products": true}))
    );
    assert_eq!(h.get("/products").await.0, 200);
    assert_eq!(
        h.get("/jira/connection").await.1,
        json!({"connected": true, "name": OWNER_NAME})
    );
}

#[tokio::test]
async fn the_session_cookie_is_opaque_and_out_of_reach_of_script_and_other_sites() {
    let h = start_with_sessions().await;
    h.connect(ALPHA).await;

    let set = h.set_cookies_for("pob_session");
    assert_eq!(set.len(), 1);
    for attribute in ["HttpOnly", "SameSite=Lax", "Path=/"] {
        assert!(set[0].contains(attribute), "{attribute}: {}", set[0]);
    }
    // Nothing about the person, and no Atlassian token, is in what the browser holds.
    let value = h.cookie("pob_session").unwrap();
    assert!(value.len() >= 32, "{value}");
    for private in [
        OWNER_ACCOUNT,
        OWNER_NAME,
        "owner@example.org",
        "mock-access",
    ] {
        assert!(!set[0].contains(private), "{private}");
    }
    // The cookie that tied the callback to this browser is gone once it has done its job.
    assert!(h.cookie("pob_login").is_none());
}

#[tokio::test]
async fn the_callback_only_works_in_the_browser_that_started_the_sign_in() {
    let h = start_with_sessions().await;
    let authorize = h.login_redirect(ALPHA).await;
    let callback = h.redirect_of(&authorize).await;

    // Another browser follows the same callback address: it never held the sign-in cookie.
    h.forget_cookies();
    let back = h.redirect_of(&callback).await;

    assert_eq!(back, format!("{CLIENT_URL}/?jira=failed"));
    assert_eq!(h.get("/me").await.0, 401);
    assert!(h.cookie("pob_session").is_none());
}

#[tokio::test]
async fn a_sign_in_that_fails_starts_no_session() {
    let h = start_with_sessions().await;
    h.jira.deny_consent(true);
    assert!(h.connect(ALPHA).await.ends_with("jira=failed"));
    assert_eq!(h.get("/me").await.0, 401);

    h.jira.deny_consent(false);
    let site = start_with_sessions_at_another_site().await;
    assert!(site.connect(ALPHA).await.ends_with("jira=no_site"));
    assert_eq!(site.get("/me").await.0, 401);
}

async fn start_with_sessions_at_another_site() -> support::Harness {
    support::start_with_sessions_at("https://another-site.example.net").await
}

#[tokio::test]
async fn logging_out_ends_the_session_and_forgets_the_atlassian_tokens() {
    let h = start_with_sessions().await;
    h.connect(ALPHA).await;
    let session = h.cookie("pob_session").unwrap();
    assert_eq!(h.get("/products/alpha/epics").await.0, 200);

    assert_eq!(h.logout().await, 204);

    assert_eq!(h.get("/me").await.0, 401);
    let cleared = h.set_cookies_for("pob_session");
    assert!(cleared.last().unwrap().contains("Max-Age=0"), "{cleared:?}");
    // The old cookie, kept by someone, is no use either.
    h.set_session_cookie(&session);
    assert_eq!(h.get("/me").await.0, 401);
}

#[tokio::test]
async fn the_ticket_is_reported_by_whoever_signed_in_and_nobody_else_gets_their_access() {
    let h = start_with_sessions().await;
    h.jira.set_consent_user(OTHER_ACCOUNT);
    h.connect(ALPHA).await;

    assert_eq!(
        h.get("/me").await.1,
        json!({"name": OTHER_NAME, "can_edit_products": false})
    );
    let (_, preview) = h
        .post(
            "/tickets/preview",
            &json!({"product_id": "alpha", "draft": complete_task(), "epic_key": "IMPL-1"}),
        )
        .await;
    assert_eq!(preview["reporter"], OTHER_NAME);
    let (status, created) = h
        .post(
            "/tickets",
            &json!({"product_id": "alpha", "draft": complete_task(), "epic_key": "IMPL-1",
                    "idempotency_key": "k"}),
        )
        .await;
    assert_eq!(status, 200, "{created}");
    assert_eq!(h.jira.issues()[0].reporter_account_id, OTHER_ACCOUNT);

    // A different person signing in, in the same browser, is a different session with their own
    // Atlassian access: they do not see the first person's.
    h.logout().await;
    h.jira.set_consent_user(OWNER_ACCOUNT);
    h.connect(ALPHA).await;
    assert_eq!(
        h.get("/me").await.1,
        json!({"name": OWNER_NAME, "can_edit_products": true})
    );
}

#[tokio::test]
async fn a_request_that_changes_something_must_come_from_the_client() {
    let h = start_with_sessions().await;
    h.connect(ALPHA).await;
    let ticket = json!({"product_id": "alpha", "draft": complete_task(), "epic_key": "IMPL-1"});

    // The browser's own cookie rides along on a request another site makes, but not its origin.
    let (foreign, _) = h
        .post_from("/tickets/preview", &ticket, Some("https://evil.example"))
        .await;
    let (own, _) = h
        .post_from("/tickets/preview", &ticket, Some(CLIENT_URL))
        .await;

    assert_eq!(foreign, 403);
    assert_eq!(own, 200);
    assert_eq!(h.logout_from("https://evil.example").await, 403);
    assert_eq!(h.get("/me").await.0, 200);
}

#[tokio::test]
async fn a_new_sign_in_shows_what_jira_has_now_not_what_was_remembered() {
    let h = start_with_sessions().await;
    h.connect(ALPHA).await;
    let (_, before) = h.get("/products/alpha/epics").await;
    assert!(!before.to_string().contains("IMPL-9"));

    // Something changes in Jira (here an epic, but it could as well be what the person may see).
    h.jira.add_epic("IMPL-9", "IMPL", "Added since", false);
    // Without a new sign-in the remembered list is still served, for a minute at most.
    assert!(
        !h.get("/products/alpha/epics")
            .await
            .1
            .to_string()
            .contains("IMPL-9")
    );

    h.logout().await;
    h.connect(ALPHA).await;
    let (status, after) = h.get("/products/alpha/epics").await;

    assert_eq!(status, 200);
    assert!(after.to_string().contains("IMPL-9"), "{after}");
}
