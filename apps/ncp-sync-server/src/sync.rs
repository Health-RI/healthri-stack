//! One sync run: settle what is in flight, list the source, and send the NCP whatever changed.
//!
//! The decisions and state transitions are described in `docs/development/ncp-sync/index.md`; this is them in
//! code. HTTP is the [`Source`]'s and [`Dispatcher`]'s business, persistence the [`Store`]'s.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use chrono::Utc;

use crate::dispatcher::{Dispatcher, Verification};
use crate::hash::canonical_hash;
use crate::source::{Source, SourceError};
use crate::store::{Event, Op, Outcome, Pending, Record, Status, Store, StoreError};

/// The Dispatcher's "contents are identical" error: the NCP already has this version.
const ERR_IDENTICAL: &str = "ERR_HD_0105";

/// The run's limits.
#[derive(Debug, Clone)]
pub struct Settings {
    /// How long a submission may go without a final report before it needs attention.
    pub pending_timeout: Duration,
    /// More deletes than this in one run are held back as a probable listing problem.
    pub max_deletes_per_run: usize,
}

/// What a run did, for its log line.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Summary {
    pub listed: usize,
    pub unchanged: usize,
    pub submitted: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub needs_attention: usize,
    /// Datasets the source couldn't serve this run; tried again next run.
    pub unreadable: usize,
    /// Datasets the source served as Turtle that doesn't parse.
    pub invalid: usize,
    /// Deletes not sent because there were more than `max_deletes_per_run`.
    pub deletes_held: usize,
}

#[derive(Debug, thiserror::Error)]
pub enum RunError {
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error("could not list the source's datasets; nothing was compared or deleted")]
    Listing(#[source] SourceError),
}

/// Runs syncs. Holds no state between runs: everything is in the store.
#[derive(Debug)]
pub struct Engine<Src, S> {
    source: Src,
    dispatcher: Dispatcher,
    store: S,
    settings: Settings,
}

impl<Src: Source + Sync, S: Store + Sync> Engine<Src, S> {
    pub const fn new(source: Src, dispatcher: Dispatcher, store: S, settings: Settings) -> Self {
        Self {
            source,
            dispatcher,
            store,
            settings,
        }
    }

    /// One run.
    ///
    /// # Errors
    ///
    /// Fails if the store fails, or if the source can't be listed (after in-flight submissions have
    /// been followed up, but before anything is compared or deleted).
    pub async fn run(&self) -> Result<Summary, RunError> {
        let mut summary = Summary::default();
        let mut records: BTreeMap<String, Record> = self
            .store
            .records()
            .await?
            .into_iter()
            .map(|record| (record.source_id.clone(), record))
            .collect();

        for record in records.values_mut() {
            if record.pending.is_some() {
                self.follow_up(record, &mut summary).await?;
            }
        }

        let listed: BTreeSet<String> = self
            .source
            .dataset_ids()
            .await
            .map_err(RunError::Listing)?
            .into_iter()
            .collect();
        summary.listed = listed.len();

        for source_id in &listed {
            let record = records
                .entry(source_id.clone())
                .or_insert_with(|| Record::new(source_id.clone(), Utc::now()));
            self.compare(record, &mut summary).await?;
        }

        self.remove_unlisted(&mut records, &listed, &mut summary)
            .await?;
        Ok(summary)
    }

    /// Advances a record's in-flight submission as far as the Dispatcher's reports allow.
    async fn follow_up(
        &self,
        record: &mut Record,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        let Some(pending) = record.pending.clone() else {
            return Ok(());
        };
        let Some(database_id) = pending.database_id.clone() else {
            // The intent was saved but the Dispatcher's answer wasn't: an earlier run stopped
            // in between, and whether the Dispatcher got the submission is unknown.
            return self
                .unclear(
                    record,
                    &pending,
                    "interrupted before the Dispatcher's answer was saved",
                    summary,
                )
                .await;
        };
        match self.dispatcher.poll(&database_id).await {
            Ok(Verification::Succeeded {
                object_id,
                correlation_id,
            }) => {
                self.succeeded(record, &pending, object_id, Some(correlation_id), summary)
                    .await
            }
            Ok(Verification::Failed {
                correlation_id,
                error_code,
                error_description: _,
            }) if error_code.as_deref() == Some(ERR_IDENTICAL) => {
                tracing::info!(source_id = %record.source_id, op = %pending.op, %correlation_id,
                    "the NCP already had this version (ERR_HD_0105); counted as succeeded");
                let object_id = record.ncp_object_id.clone();
                self.succeeded(record, &pending, object_id, Some(correlation_id), summary)
                    .await
            }
            Ok(Verification::Failed {
                correlation_id,
                error_code,
                error_description,
            }) => {
                let error = describe(error_code.as_deref(), error_description.as_deref());
                self.refused(record, &pending, &error, Some(correlation_id), summary)
                    .await
            }
            Ok(Verification::Pending) => {
                tracing::debug!(source_id = %record.source_id, op = %pending.op, %database_id,
                    since = %pending.since, "submission still waiting for its final report");
                self.check_timeout(record, &pending, summary).await
            }
            Err(error) => {
                tracing::warn!(source_id = %record.source_id, op = %pending.op, %database_id, %error,
                    "could not follow up a submission; trying again next run");
                self.check_timeout(record, &pending, summary).await
            }
        }
    }

    async fn check_timeout(
        &self,
        record: &mut Record,
        pending: &Pending,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        let waited = Utc::now()
            .signed_duration_since(pending.since)
            .to_std()
            .unwrap_or_default();
        if waited <= self.settings.pending_timeout {
            return Ok(());
        }
        let error = "no final report from the Dispatcher in time";
        record.status = Status::NeedsAttention;
        record.last_error = Some(error.to_owned());
        self.settle(record, pending, Outcome::NeedsAttention, None, summary)
            .await
    }

    /// Compares a listed dataset with what the NCP has, and submits a create or update if they
    /// differ.
    async fn compare(&self, record: &mut Record, summary: &mut Summary) -> Result<(), StoreError> {
        if record.pending.is_some() || record.status == Status::NeedsAttention {
            return Ok(());
        }
        let turtle = match self.source.dataset_turtle(&record.source_id).await {
            Ok(Some(turtle)) => turtle,
            // Gone since the listing: the next run's listing will say so.
            Ok(None) => return Ok(()),
            Err(error) => {
                tracing::warn!(source_id = %record.source_id, %error,
                    "could not read the dataset from the source; trying again next run");
                summary.unreadable += 1;
                return Ok(());
            }
        };
        let hash = match canonical_hash(&turtle) {
            Ok(hash) => hash,
            Err(error) => {
                summary.invalid += 1;
                return self.source_invalid(record, &error.to_string()).await;
            }
        };

        if record.ncp_object_id.is_some() && record.synced_hash.as_deref() == Some(&hash) {
            tracing::debug!(source_id = %record.source_id, "unchanged");
            summary.unchanged += 1;
            if record.status != Status::Synced {
                // A refused or unreadable version was reverted to what the NCP has.
                record.status = Status::Synced;
                record.attempted_hash = None;
                record.last_error = None;
                record.updated_at = Utc::now();
                self.store.save(record, None).await?;
            }
            return Ok(());
        }
        if record.status == Status::Failed && record.attempted_hash.as_deref() == Some(&hash) {
            // The NCP refused exactly this version already.
            tracing::debug!(source_id = %record.source_id, "unchanged since the NCP refused it");
            summary.unchanged += 1;
            return Ok(());
        }
        let op = if record.ncp_object_id.is_some() {
            Op::Update
        } else {
            Op::Create
        };
        self.submit(record, op, Some(hash), Some(turtle), summary)
            .await
    }

    /// Records that the source served the dataset as Turtle that doesn't parse. Nothing is sent.
    async fn source_invalid(&self, record: &mut Record, reason: &str) -> Result<(), StoreError> {
        let error = format!("the source's Turtle for this dataset is invalid: {reason}");
        if record.status == Status::Failed && record.last_error.as_deref() == Some(&error) {
            return Ok(());
        }
        tracing::warn!(source_id = %record.source_id, %error,
            "not sent: the source's Turtle for this dataset is invalid (logged once, until it changes)");
        record.status = Status::Failed;
        record.attempted_hash = None;
        record.last_error = Some(error);
        record.updated_at = Utc::now();
        self.store.save(record, None).await
    }

    /// Deletes, from the NCP, every dataset it has that the source no longer lists, unless there are
    /// suspiciously many.
    async fn remove_unlisted(
        &self,
        records: &mut BTreeMap<String, Record>,
        listed: &BTreeSet<String>,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        let unlisted = records.values_mut().filter(|record| {
            !listed.contains(&record.source_id)
                && record.pending.is_none()
                && record.status != Status::NeedsAttention
        });
        let (to_delete, never_published): (Vec<_>, Vec<_>) =
            unlisted.partition(|record| record.ncp_object_id.is_some());

        for record in never_published {
            if record.status == Status::Failed {
                // Refused or unreadable, and now gone: nothing left to do for it.
                record.status = Status::Deleted;
                record.attempted_hash = None;
                record.last_error = None;
                record.updated_at = Utc::now();
                self.store.save(record, None).await?;
            }
        }

        if to_delete.len() > self.settings.max_deletes_per_run {
            tracing::error!(
                count = to_delete.len(),
                max = self.settings.max_deletes_per_run,
                "more datasets disappeared from the source than SYNC_MAX_DELETES_PER_RUN allows; \
                 no deletes sent this run"
            );
            summary.deletes_held = to_delete.len();
            return Ok(());
        }
        for record in to_delete {
            self.submit(record, Op::Delete, None, None, summary).await?;
        }
        Ok(())
    }

    /// Saves the intent, sends the submission, and saves the Dispatcher's answer.
    async fn submit(
        &self,
        record: &mut Record,
        op: Op,
        hash: Option<String>,
        turtle: Option<String>,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        let mut pending = Pending {
            op,
            hash,
            database_id: None,
            since: Utc::now(),
        };
        record.pending = Some(pending.clone());
        record.updated_at = pending.since;
        // Saved before the call, so a crash in between is noticed rather than repeated.
        self.store.save(record, None).await?;
        summary.submitted += 1;

        let object_id = record.ncp_object_id.clone().unwrap_or_default();
        let body = turtle.unwrap_or_default();
        let answer = match op {
            Op::Create => self.dispatcher.create(body).await.map(Some),
            Op::Update => self.dispatcher.update(&object_id, body).await.map(Some),
            Op::Delete => self.dispatcher.delete(&object_id).await,
        };
        match answer {
            Ok(Some(submitted)) => {
                tracing::info!(source_id = %record.source_id, %op,
                    ncp_object_id = record.ncp_object_id.as_deref().unwrap_or_default(),
                    database_id = %submitted.database_id, "submitted to the Dispatcher");
                pending.database_id = Some(submitted.database_id);
                record.pending = Some(pending);
                record.updated_at = Utc::now();
                self.store.save(record, None).await
            }
            // A delete answered with no handle to follow: the 200 is the outcome.
            Ok(None) => {
                let object_id = record.ncp_object_id.clone();
                self.succeeded(record, &pending, object_id, None, summary)
                    .await
            }
            Err(error) if error.was_not_sent() => self.not_sent(record, &error.to_string()).await,
            Err(error) if error.is_rejection() => {
                self.refused(record, &pending, &error.to_string(), None, summary)
                    .await
            }
            Err(error) => {
                self.unclear(record, &pending, &error.to_string(), summary)
                    .await
            }
        }
    }

    /// The submission never reached the Dispatcher: forget it and try again next run.
    async fn not_sent(&self, record: &mut Record, error: &str) -> Result<(), StoreError> {
        tracing::warn!(source_id = %record.source_id, op = %record.pending.as_ref().map_or("", |p| p.op.as_str()),
            %error, "could not reach the Dispatcher; trying again next run");
        record.pending = None;
        record.last_error = Some(error.to_owned());
        record.updated_at = Utc::now();
        self.store.save(record, None).await
    }

    async fn succeeded(
        &self,
        record: &mut Record,
        pending: &Pending,
        object_id: Option<String>,
        correlation_id: Option<String>,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        match pending.op {
            Op::Create | Op::Update => {
                let Some(object_id) = object_id.or_else(|| record.ncp_object_id.clone()) else {
                    record.status = Status::NeedsAttention;
                    record.last_error =
                        Some("the Dispatcher reported success without an objectId".to_owned());
                    return self
                        .settle(
                            record,
                            pending,
                            Outcome::NeedsAttention,
                            correlation_id,
                            summary,
                        )
                        .await;
                };
                if record
                    .ncp_object_id
                    .as_ref()
                    .is_some_and(|ours| *ours != object_id)
                {
                    tracing::warn!(source_id = %record.source_id, "the NCP reported a different objectId for an update; keeping the new one");
                }
                record.status = Status::Synced;
                record.ncp_object_id = Some(object_id);
                record.synced_hash.clone_from(&pending.hash);
            }
            Op::Delete => {
                record.status = Status::Deleted;
                record.synced_hash = None;
                record.attempted_hash = None;
                record.last_error = None;
                let deleted = record.ncp_object_id.take();
                return self
                    .settle_deleting(
                        record,
                        pending,
                        Outcome::Succeeded,
                        correlation_id,
                        deleted,
                        summary,
                    )
                    .await;
            }
        }
        record.attempted_hash = None;
        record.last_error = None;
        self.settle(record, pending, Outcome::Succeeded, correlation_id, summary)
            .await
    }

    /// The Dispatcher or the NCP clearly refused the submission.
    async fn refused(
        &self,
        record: &mut Record,
        pending: &Pending,
        error: &str,
        correlation_id: Option<String>,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        record.last_error = Some(error.to_owned());
        let outcome = if pending.op == Op::Delete {
            // Repeating a refused delete every run would only repeat the refusal.
            record.status = Status::NeedsAttention;
            Outcome::NeedsAttention
        } else {
            record.status = Status::Failed;
            record.attempted_hash.clone_from(&pending.hash);
            Outcome::Failed
        };
        self.settle(record, pending, outcome, correlation_id, summary)
            .await
    }

    /// Whether the Dispatcher got the submission is unknown. A create can't be repeated without
    /// risking a duplicate, so it needs attention; an update or delete is tried again next run.
    async fn unclear(
        &self,
        record: &mut Record,
        pending: &Pending,
        error: &str,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        record.last_error = Some(error.to_owned());
        if pending.op == Op::Create {
            record.status = Status::NeedsAttention;
            return self
                .settle(record, pending, Outcome::NeedsAttention, None, summary)
                .await;
        }
        tracing::warn!(source_id = %record.source_id, op = %pending.op,
            database_id = pending.database_id.as_deref().unwrap_or_default(), %error,
            "submission outcome unknown; trying again next run");
        record.pending = None;
        record.updated_at = Utc::now();
        self.store.save(record, None).await
    }

    /// Ends the in-flight submission and logs its outcome, in one write. The event names the
    /// record's objectId, or for a successful delete the one just deleted.
    async fn settle(
        &self,
        record: &mut Record,
        pending: &Pending,
        outcome: Outcome,
        correlation_id: Option<String>,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        self.settle_deleting(record, pending, outcome, correlation_id, None, summary)
            .await
    }

    async fn settle_deleting(
        &self,
        record: &mut Record,
        pending: &Pending,
        outcome: Outcome,
        correlation_id: Option<String>,
        deleted_object_id: Option<String>,
        summary: &mut Summary,
    ) -> Result<(), StoreError> {
        match outcome {
            Outcome::Succeeded => summary.succeeded += 1,
            Outcome::Failed => summary.failed += 1,
            Outcome::NeedsAttention => summary.needs_attention += 1,
        }
        let now = Utc::now();
        record.pending = None;
        record.updated_at = now;
        log_outcome(
            record,
            pending,
            outcome,
            correlation_id.as_deref(),
            deleted_object_id.as_deref(),
        );
        let event = Event {
            source_id: record.source_id.clone(),
            op: pending.op,
            outcome,
            ncp_object_id: record.ncp_object_id.clone().or(deleted_object_id),
            database_id: pending.database_id.clone(),
            correlation_id,
            error: record
                .last_error
                .clone()
                .filter(|_| outcome != Outcome::Succeeded),
            at: now,
        };
        self.store.save(record, Some(&event)).await
    }
}

/// The one log line for every settled submission, matching the `sync_event` row written with it:
/// `info` for a success, `warn` for a refusal, `error` for anything a person has to resolve.
fn log_outcome(
    record: &Record,
    pending: &Pending,
    outcome: Outcome,
    correlation_id: Option<&str>,
    deleted_object_id: Option<&str>,
) {
    macro_rules! log_at {
        ($level:ident, $message:literal) => {
            tracing::$level!(
                source_id = %record.source_id,
                op = %pending.op,
                %outcome,
                status = ?record.status,
                ncp_object_id = record.ncp_object_id.as_deref().or(deleted_object_id).unwrap_or_default(),
                database_id = pending.database_id.as_deref().unwrap_or_default(),
                correlation_id = correlation_id.unwrap_or_default(),
                error = record.last_error.as_deref().unwrap_or_default(),
                $message
            )
        };
    }
    match outcome {
        Outcome::Succeeded => log_at!(info, "NCP sync succeeded"),
        Outcome::Failed => log_at!(
            warn,
            "NCP sync refused; not resent until the dataset changes"
        ),
        Outcome::NeedsAttention => log_at!(error, "NCP sync needs attention; see the runbook"),
    }
}

fn describe(code: Option<&str>, description: Option<&str>) -> String {
    match (code, description) {
        (Some(code), Some(description)) => format!("{code}: {description}"),
        (Some(text), None) | (None, Some(text)) => text.to_owned(),
        (None, None) => "refused without an error code".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::describe;

    #[test]
    fn an_error_is_described_by_its_code_and_description() {
        assert_eq!(
            describe(Some("ERR_HD_0101"), Some("invalid")),
            "ERR_HD_0101: invalid"
        );
        assert_eq!(describe(Some("ERR_HD_0101"), None), "ERR_HD_0101");
        assert_eq!(describe(None, None), "refused without an error code");
    }
}
