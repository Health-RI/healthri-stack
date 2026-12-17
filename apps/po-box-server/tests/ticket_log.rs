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

/// When the tickets of these tests were made: 14 November 2023, 22:13:20 UTC.
const CREATED_AT: u64 = 1_700_000_000;

fn ticket(account: &str, key: &str, jira_key: &str) -> LoggedTicket {
    LoggedTicket {
        at: CREATED_AT,
        account_id: account.to_owned(),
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

async fn tickets_before_a_time_are_forgotten_and_later_ones_kept(log: &dyn TicketLog) {
    let at = |ticket: LoggedTicket, at: u64| LoggedTicket { at, ..ticket };
    log.record(at(ticket("acc-1", "old", "IMPL-1"), 1_000))
        .await
        .unwrap();
    log.record(at(ticket("acc-1", "on-the-line", "IMPL-2"), 2_000))
        .await
        .unwrap();
    log.record(at(ticket("acc-2", "new", "IMPL-3"), 3_000))
        .await
        .unwrap();

    let removed = log.forget_before(2_000).await.unwrap();

    assert_eq!(removed, 1);
    assert_eq!(log.find("acc-1", "old").await.unwrap(), None);
    // What is kept is kept whole, with the time it was made.
    assert_eq!(
        log.find("acc-1", "on-the-line").await.unwrap().unwrap().at,
        2_000
    );
    assert!(log.find("acc-2", "new").await.unwrap().is_some());
    // Nothing left to forget the second time.
    assert_eq!(log.forget_before(2_000).await.unwrap(), 0);
}

/// A key that was forgotten is free again: a request with it is a new attempt, not a repeat.
async fn a_forgotten_key_can_be_recorded_again(log: &dyn TicketLog) {
    log.record(ticket("acc-1", "attempt-1", "IMPL-1"))
        .await
        .unwrap();
    log.forget_before(CREATED_AT + 1).await.unwrap();

    log.record(ticket("acc-1", "attempt-1", "IMPL-9"))
        .await
        .unwrap();

    assert_eq!(
        log.find("acc-1", "attempt-1")
            .await
            .unwrap()
            .unwrap()
            .jira_key,
        "IMPL-9"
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
                    TestDatabase::run(|pool| async move {
                        super::$check(&PgTicketLog::new(pool)).await;
                    })
                    .await;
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
    tickets_before_a_time_are_forgotten_and_later_ones_kept,
    a_forgotten_key_can_be_recorded_again,
);

#[tokio::test]
async fn two_requests_with_one_key_at_once_leave_one_entry_in_memory() {
    two_requests_with_one_key_at_once_leave_one_entry(Arc::new(MemoryTicketLog::default())).await;
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn two_requests_with_one_key_at_once_leave_one_entry_in_postgres() {
    TestDatabase::run(|pool| async move {
        two_requests_with_one_key_at_once_leave_one_entry(Arc::new(PgTicketLog::new(pool))).await;
    })
    .await;
}

/// A row written by hand, with only some of the four token counts.
const PARTIAL_COUNTS_ROW: &str = "INSERT INTO created_tickets \
    (account_id, idempotency_key, product_id, project_key, issue_type, jira_key, input_tokens) \
    VALUES ('acc', 'k', 'alpha', 'IMPL', 'Task', 'IMPL-1', 5)";

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn the_table_refuses_token_counts_stored_in_part() {
    TestDatabase::run(|pool| async move {
        let refused = sqlx::query(PARTIAL_COUNTS_ROW).execute(&pool).await;

        assert!(refused.is_err(), "a row with only one count was stored");
    })
    .await;
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn a_negative_count_is_refused_by_the_table() {
    TestDatabase::run(|pool| async move {
        let refused = sqlx::query(
            "INSERT INTO created_tickets \
             (account_id, idempotency_key, product_id, project_key, issue_type, jira_key, \
              input_tokens, output_tokens, cache_write_tokens, cache_read_tokens) \
             VALUES ('acc', 'k', 'alpha', 'IMPL', 'Task', 'IMPL-1', -1, 0, 0, 0)",
        )
        .execute(&pool)
        .await;

        assert!(refused.is_err());
    })
    .await;
}
