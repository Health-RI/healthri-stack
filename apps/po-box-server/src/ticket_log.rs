//! The log of the tickets PO Box created: who made which ticket, when, for which product, and
//! roughly how many model tokens the conversation behind it used.
//!
//! One row per created ticket, keyed by the account and the idempotency key the create request
//! carried, which makes it a second job as well: a request whose key is in the log is a repeat and
//! gets the ticket the first one made. The in-memory `tickets::CreatedStore` still decides who
//! creates when two requests with one key arrive together; this is what remembers across a restart.
//!
//! It stores no title, description or anything else the person wrote (the ticket itself is in
//! Jira), and nothing reads it but whoever queries the database: there is no endpoint or screen for
//! it. Rows are kept for 24 months, and `retention` removes older ones (see `migrations/0003_…`).
//!
//! Like the catalog, it sits behind a small trait with a Postgres implementation and an in-memory
//! one, held to the same behaviour by `tests/ticket_log.rs`.

use std::{
    future::Future,
    pin::Pin,
    sync::{Mutex, PoisonError},
};

use sqlx::{PgPool, Row};

use crate::token_usage::TokenUsage;

#[derive(Debug, thiserror::Error)]
pub enum TicketLogError {
    #[error("the ticket log could not be read from or written to the database")]
    Unavailable(#[source] Box<dyn std::error::Error + Send + Sync>),
    /// What is stored (or is to be stored) is not something the log writes: a count that does not
    /// fit its column, or token counts of which only some are there. Only a row edited by hand, or
    /// written by another program, can come to this.
    #[error("the ticket log holds or was given a value it does not write: {0}")]
    Unwritable(&'static str),
}

fn unavailable(error: sqlx::Error) -> TicketLogError {
    TicketLogError::Unavailable(Box::new(error))
}

/// What the log's methods return, boxed so the log can be used as a `dyn TicketLog`.
pub type TicketLogFuture<'a, T> =
    Pin<Box<dyn Future<Output = Result<T, TicketLogError>> + Send + 'a>>;

/// One created ticket, as the log keeps it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoggedTicket {
    /// When it was created, in seconds since 1 January 1970 (UTC): what retention counts from.
    pub at: u64,
    /// The Atlassian account that created it.
    pub account_id: String,
    /// The key the create request carried; with the account it identifies one attempt.
    pub idempotency_key: String,
    pub product_id: String,
    /// The Jira project the ticket went to.
    pub project_key: String,
    /// Jira's name for the ticket's type.
    pub issue_type: String,
    /// The key Jira gave it, such as `IMPL-123`.
    pub jira_key: String,
    /// The tokens the browser reported for the conversation; none when it reported none.
    pub usage: Option<TokenUsage>,
}

pub trait TicketLog: Send + Sync + std::fmt::Debug {
    /// The ticket the account's create request with this key made, if one did.
    fn find<'a>(
        &'a self,
        account_id: &'a str,
        idempotency_key: &'a str,
    ) -> TicketLogFuture<'a, Option<LoggedTicket>>;

    /// Remembers a created ticket. When the account and key are in the log already nothing is
    /// written and the first entry stays: a repeat never rewrites who or when.
    fn record(&self, ticket: LoggedTicket) -> TicketLogFuture<'_, ()>;

    /// Removes the tickets created before `before` (seconds since 1 January 1970) and says how
    /// many there were. A ticket created exactly at `before` stays.
    fn forget_before(&self, before: u64) -> TicketLogFuture<'_, usize>;
}

/// A count as the `bigint` column holds it. Counts are refused above
/// `token_usage::MAX_REPORTED_TOKENS` before they get here, so a count that does not fit is a
/// bug, and is said so rather than stored as another number.
fn column(count: u64) -> Result<i64, TicketLogError> {
    i64::try_from(count).map_err(|_| TicketLogError::Unwritable("a token count over the column"))
}

/// A count read from its column.
fn count(value: i64) -> Result<u64, TicketLogError> {
    u64::try_from(value).map_err(|_| TicketLogError::Unwritable("a negative token count"))
}

/// The four columns as the usage they hold: all four or none. The table's `CHECK` keeps them so;
/// a row that is not is said so rather than read as zeros.
fn usage_of(
    input: Option<i64>,
    output: Option<i64>,
    cache_write: Option<i64>,
    cache_read: Option<i64>,
) -> Result<Option<TokenUsage>, TicketLogError> {
    match (input, output, cache_write, cache_read) {
        (None, None, None, None) => Ok(None),
        (Some(input), Some(output), Some(cache_write), Some(cache_read)) => Ok(Some(TokenUsage {
            input_tokens: count(input)?,
            output_tokens: count(output)?,
            cache_write_tokens: count(cache_write)?,
            cache_read_tokens: count(cache_read)?,
        })),
        _ => Err(TicketLogError::Unwritable("token counts stored in part")),
    }
}

#[derive(Debug, Clone)]
pub struct PgTicketLog {
    pool: PgPool,
}

impl PgTicketLog {
    #[must_use]
    pub const fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

impl TicketLog for PgTicketLog {
    fn find<'a>(
        &'a self,
        account_id: &'a str,
        idempotency_key: &'a str,
    ) -> TicketLogFuture<'a, Option<LoggedTicket>> {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT EXTRACT(EPOCH FROM at)::bigint AS at_secs, product_id, project_key, \
                 issue_type, jira_key, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens \
                 FROM created_tickets WHERE account_id = $1 AND idempotency_key = $2",
            )
            .bind(account_id)
            .bind(idempotency_key)
            .fetch_optional(&self.pool)
            .await
            .map_err(unavailable)?;
            row.map(|row| {
                let input: Option<i64> = row.try_get("input_tokens").map_err(unavailable)?;
                let output: Option<i64> = row.try_get("output_tokens").map_err(unavailable)?;
                let cache_write: Option<i64> =
                    row.try_get("cache_write_tokens").map_err(unavailable)?;
                let cache_read: Option<i64> =
                    row.try_get("cache_read_tokens").map_err(unavailable)?;
                let usage = usage_of(input, output, cache_write, cache_read)?;
                let at: i64 = row.try_get("at_secs").map_err(unavailable)?;
                Ok(LoggedTicket {
                    at: u64::try_from(at)
                        .map_err(|_| TicketLogError::Unwritable("a time before 1970"))?,
                    account_id: account_id.to_owned(),
                    idempotency_key: idempotency_key.to_owned(),
                    product_id: row.try_get("product_id").map_err(unavailable)?,
                    project_key: row.try_get("project_key").map_err(unavailable)?,
                    issue_type: row.try_get("issue_type").map_err(unavailable)?,
                    jira_key: row.try_get("jira_key").map_err(unavailable)?,
                    usage,
                })
            })
            .transpose()
        })
    }

    fn record(&self, ticket: LoggedTicket) -> TicketLogFuture<'_, ()> {
        Box::pin(async move {
            let usage = ticket.usage.as_ref();
            let column_of =
                |count: fn(&TokenUsage) -> u64| usage.map(|usage| column(count(usage))).transpose();
            let (input, output, cache_write, cache_read) = (
                column_of(|usage| usage.input_tokens)?,
                column_of(|usage| usage.output_tokens)?,
                column_of(|usage| usage.cache_write_tokens)?,
                column_of(|usage| usage.cache_read_tokens)?,
            );
            sqlx::query(
                "INSERT INTO created_tickets \
                 (at, account_id, idempotency_key, product_id, project_key, issue_type, \
                  jira_key, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens) \
                 VALUES (to_timestamp($1::bigint::double precision), $2, $3, $4, $5, $6, $7, $8, \
                  $9, $10, $11) \
                 ON CONFLICT (account_id, idempotency_key) DO NOTHING",
            )
            .bind(column(ticket.at)?)
            .bind(&ticket.account_id)
            .bind(&ticket.idempotency_key)
            .bind(&ticket.product_id)
            .bind(&ticket.project_key)
            .bind(&ticket.issue_type)
            .bind(&ticket.jira_key)
            .bind(input)
            .bind(output)
            .bind(cache_write)
            .bind(cache_read)
            .execute(&self.pool)
            .await
            .map_err(unavailable)?;
            Ok(())
        })
    }

    fn forget_before(&self, before: u64) -> TicketLogFuture<'_, usize> {
        Box::pin(async move {
            let removed = sqlx::query(
                "DELETE FROM created_tickets WHERE at < to_timestamp($1::bigint::double precision)",
            )
            .bind(column(before)?)
            .execute(&self.pool)
            .await
            .map_err(unavailable)?;
            Ok(usize::try_from(removed.rows_affected()).unwrap_or(usize::MAX))
        })
    }
}

/// The log kept in memory, for tests. Nothing survives it.
#[derive(Debug, Default)]
pub struct MemoryTicketLog {
    tickets: Mutex<Vec<LoggedTicket>>,
}

impl MemoryTicketLog {
    /// Everything recorded, oldest first, for a test to look at.
    #[must_use]
    pub fn entries(&self) -> Vec<LoggedTicket> {
        self.tickets
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl TicketLog for MemoryTicketLog {
    fn find<'a>(
        &'a self,
        account_id: &'a str,
        idempotency_key: &'a str,
    ) -> TicketLogFuture<'a, Option<LoggedTicket>> {
        Box::pin(async move {
            Ok(self
                .tickets
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .iter()
                .find(|ticket| {
                    ticket.account_id == account_id && ticket.idempotency_key == idempotency_key
                })
                .cloned())
        })
    }

    fn record(&self, ticket: LoggedTicket) -> TicketLogFuture<'_, ()> {
        Box::pin(async move {
            {
                let mut tickets = self.tickets.lock().unwrap_or_else(PoisonError::into_inner);
                let known = tickets.iter().any(|logged| {
                    logged.account_id == ticket.account_id
                        && logged.idempotency_key == ticket.idempotency_key
                });
                if !known {
                    tickets.push(ticket);
                }
            }
            Ok(())
        })
    }

    fn forget_before(&self, before: u64) -> TicketLogFuture<'_, usize> {
        Box::pin(async move {
            let mut tickets = self.tickets.lock().unwrap_or_else(PoisonError::into_inner);
            let held = tickets.len();
            tickets.retain(|ticket| ticket.at >= before);
            Ok(held - tickets.len())
        })
    }
}
