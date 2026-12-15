//! What every [`TicketLog`] must do, run against both implementations: the in-memory one the
//! server's other tests use, and the Postgres one the server runs on.
//!
//! The Postgres half needs a Postgres it may create databases on; see `test_database`. Run it with
//! `DATABASE_URL=… cargo test -p po-box-server --test ticket_log -- --ignored`
//! (`pnpm nx run po-box-server:test-postgres`).

// A failed expectation is how a test fails.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod test_database;

use std::sync::Arc;

use po_box_server::{
    ticket_log::{LoggedTicket, MemoryTicketLog, PgTicketLog, TicketLog},
    token_usage::TokenUsage,
};
use test_database::TestDatabase;

fn ticket(account: &str, key: &str, jira_key: &str) -> LoggedTicket {
    LoggedTicket {
        account_id: account.to_owned(),
        account_name: Some("Pat Owner".to_owned()),
        idempotency_key: key.to_owned(),
        product_id: "alpha".to_owned(),
        project_key: "IMPL".to_owned(),
        issue_type: "Story".to_owned(),
        jira_key: jira_key.to_owned(),
        usage: Some(TokenUsage {
            input_tokens: 1_200,
            output_tokens: 3_400,
            cache_write_tokens: 560,
            cache_read_tokens: 7_800,
        }),
    }
}

async fn a_key_nobody_used_finds_nothing(log: &dyn TicketLog) {
    assert_eq!(log.find("acc-1", "attempt-1").await.unwrap(), None);
}

async fn a_recorded_ticket_is_found_by_its_account_and_key_with_everything_it_was_recorded_with(
    log: &dyn TicketLog,
) {
    let recorded = ticket("acc-1", "attempt-1", "IMPL-1");
    log.record(recorded.clone()).await.unwrap();

    assert_eq!(
        log.find("acc-1", "attempt-1").await.unwrap(),
        Some(recorded)
    );
}

async fn the_same_key_of_another_account_is_another_attempt(log: &dyn TicketLog) {
    log.record(ticket("acc-1", "attempt-1", "IMPL-1"))
        .await
        .unwrap();

    assert_eq!(log.find("acc-2", "attempt-1").await.unwrap(), None);
    log.record(ticket("acc-2", "attempt-1", "IMPL-2"))
        .await
        .unwrap();
    assert_eq!(
        log.find("acc-2", "attempt-1")
            .await
            .unwrap()
            .unwrap()
            .jira_key,
        "IMPL-2"
    );
    assert_eq!(
        log.find("acc-1", "attempt-1")
            .await
            .unwrap()
            .unwrap()
            .jira_key,
        "IMPL-1"
    );
}

async fn recording_a_key_again_keeps_the_first_ticket_and_does_not_fail(log: &dyn TicketLog) {
    log.record(ticket("acc-1", "attempt-1", "IMPL-1"))
        .await
        .unwrap();

    log.record(ticket("acc-1", "attempt-1", "IMPL-2"))
        .await
        .unwrap();

    assert_eq!(
        log.find("acc-1", "attempt-1")
            .await
            .unwrap()
            .unwrap()
            .jira_key,
        "IMPL-1"
    );
}

async fn a_ticket_recorded_without_token_counts_is_found_without_them(log: &dyn TicketLog) {
    let mut recorded = ticket("acc-1", "attempt-1", "IMPL-1");
    recorded.usage = None;
    recorded.account_name = None;
    log.record(recorded.clone()).await.unwrap();

    assert_eq!(
        log.find("acc-1", "attempt-1").await.unwrap(),
        Some(recorded)
    );
}

async fn counts_of_zero_are_kept_as_zero_and_not_as_missing(log: &dyn TicketLog) {
    let mut recorded = ticket("acc-1", "attempt-1", "IMPL-1");
    recorded.usage = Some(TokenUsage::default());
    log.record(recorded.clone()).await.unwrap();

    assert_eq!(
        log.find("acc-1", "attempt-1").await.unwrap(),
        Some(recorded)
    );
}

async fn two_requests_with_one_key_at_once_leave_one_entry(log: Arc<dyn TicketLog>) {
    let first = Arc::clone(&log);
    let second = Arc::clone(&log);
    let (a, b) = tokio::join!(
        tokio::spawn(async move { first.record(ticket("acc-1", "attempt-1", "IMPL-1")).await }),
        tokio::spawn(async move { second.record(ticket("acc-1", "attempt-1", "IMPL-2")).await }),
    );

    // Neither fails; one of the two tickets is what the log holds.
    a.unwrap().unwrap();
    b.unwrap().unwrap();
    let kept = log.find("acc-1", "attempt-1").await.unwrap().unwrap();
    assert!(["IMPL-1", "IMPL-2"].contains(&kept.jira_key.as_str()));
}

macro_rules! contract {
    ($($check:ident),+ $(,)?) => {
        mod memory {
            use super::*;
            $(
                #[tokio::test]
                async fn $check() {
                    super::$check(&MemoryTicketLog::default()).await;
                }
            )+
        }
        mod postgres {
            use super::*;
            $(
                #[tokio::test]
                #[ignore = "needs Postgres: set DATABASE_URL"]
                async fn $check() {
                    let database = TestDatabase::create().await;
                    super::$check(&PgTicketLog::new(database.pool.clone())).await;
                    database.drop().await;
                }
            )+
        }
    };
}

contract!(
    a_key_nobody_used_finds_nothing,
    a_recorded_ticket_is_found_by_its_account_and_key_with_everything_it_was_recorded_with,
    the_same_key_of_another_account_is_another_attempt,
    recording_a_key_again_keeps_the_first_ticket_and_does_not_fail,
    a_ticket_recorded_without_token_counts_is_found_without_them,
    counts_of_zero_are_kept_as_zero_and_not_as_missing,
);

#[tokio::test]
async fn two_requests_with_one_key_at_once_leave_one_entry_in_memory() {
    two_requests_with_one_key_at_once_leave_one_entry(Arc::new(MemoryTicketLog::default())).await;
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn two_requests_with_one_key_at_once_leave_one_entry_in_postgres() {
    let database = TestDatabase::create().await;
    two_requests_with_one_key_at_once_leave_one_entry(Arc::new(PgTicketLog::new(
        database.pool.clone(),
    )))
    .await;
    database.drop().await;
}
