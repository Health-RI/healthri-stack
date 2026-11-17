//! The service's state: one [`Record`] per source dataset, and an append-only log of [`Event`]s.
//!
//! [`Store`] is what the sync logic sees. [`PgStore`] is the real one; [`MemoryStore`] holds the
//! same in memory so the sync logic is tested without a database. Neither stores a payload.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};

use chrono::{DateTime, Utc};
use sqlx::PgPool;
use sqlx::pool::PoolConnection;

/// A record's settled state, whatever is in flight for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type)]
#[sqlx(type_name = "TEXT", rename_all = "snake_case")]
pub enum Status {
    /// The NCP has the dataset, as `synced_hash`.
    Synced,
    /// The NCP doesn't have it (any more).
    Deleted,
    /// The last create or update was refused, or the dataset couldn't be read from the source. If the
    /// NCP still has an older version, `ncp_object_id` and `synced_hash` say so.
    Failed,
    /// The service can't tell what the NCP has. Left alone until someone resolves it.
    NeedsAttention,
}

/// What a submission asks of the NCP.
#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type)]
#[sqlx(type_name = "TEXT", rename_all = "snake_case")]
pub enum Op {
    Create,
    Update,
    Delete,
}

/// How a submission ended, for the event log.
#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type)]
#[sqlx(type_name = "TEXT", rename_all = "snake_case")]
pub enum Outcome {
    Succeeded,
    Failed,
    NeedsAttention,
}

impl Op {
    /// The value stored in the database and shown in logs.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Update => "update",
            Self::Delete => "delete",
        }
    }
}

impl std::fmt::Display for Op {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Outcome {
    /// The value stored in the database and shown in logs.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::NeedsAttention => "needs_attention",
        }
    }
}

impl std::fmt::Display for Outcome {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A submission in flight.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub op: Op,
    /// Hash of the body sent; none for a delete.
    pub hash: Option<String>,
    /// The Dispatcher's handle; none until it has answered.
    pub database_id: Option<String>,
    pub since: DateTime<Utc>,
}

/// One source dataset as far as the NCP is concerned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub source_id: String,
    pub status: Status,
    /// The NCP's id for the dataset, while it has it.
    pub ncp_object_id: Option<String>,
    /// Hash of the version the NCP has; set exactly when `ncp_object_id` is.
    pub synced_hash: Option<String>,
    /// Hash of a version the NCP refused, so it isn't sent again unchanged.
    pub attempted_hash: Option<String>,
    pub pending: Option<Pending>,
    pub last_error: Option<String>,
    pub updated_at: DateTime<Utc>,
}

impl Record {
    /// A dataset the NCP has never had.
    #[must_use]
    pub const fn new(source_id: String, now: DateTime<Utc>) -> Self {
        Self {
            source_id,
            status: Status::Deleted,
            ncp_object_id: None,
            synced_hash: None,
            attempted_hash: None,
            pending: None,
            last_error: None,
            updated_at: now,
        }
    }
}

/// One line of the audit log: a submission's outcome.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub source_id: String,
    pub op: Op,
    pub outcome: Outcome,
    pub ncp_object_id: Option<String>,
    pub database_id: Option<String>,
    pub correlation_id: Option<String>,
    pub error: Option<String>,
    pub at: DateTime<Utc>,
}

#[derive(Debug, thiserror::Error)]
#[error("the sync state could not be read or written")]
pub struct StoreError(#[from] sqlx::Error);

/// Where records and events are kept.
pub trait Store {
    /// Every record.
    fn records(&self) -> impl Future<Output = Result<Vec<Record>, StoreError>> + Send;

    /// Writes `record` (inserting or replacing it) and appends `event`, if any, atomically.
    fn save(
        &self,
        record: &Record,
        event: Option<&Event>,
    ) -> impl Future<Output = Result<(), StoreError>> + Send;
}

/// The Postgres store (the tables in `migrations/`).
#[derive(Debug, Clone)]
pub struct PgStore {
    db: PgPool,
}

/// Key of the advisory lock that keeps sync runs from overlapping, across instances. Any
/// constant works, as long as nothing else on the database uses the same one.
const RUN_LOCK_KEY: i64 = 0x6e63_705f_7379_6e63; // "ncp_sync"

/// Held while a run is in progress; see [`PgStore::try_lock`].
#[derive(Debug)]
pub struct RunLock(PoolConnection<sqlx::Postgres>);

impl RunLock {
    /// Releases the lock. Should this never run (a crash), the lock goes with the connection.
    ///
    /// # Errors
    ///
    /// Fails if the database can't be reached; the connection then closes, releasing it anyway.
    pub async fn release(mut self) -> Result<(), StoreError> {
        sqlx::query("SELECT pg_advisory_unlock($1)")
            .bind(RUN_LOCK_KEY)
            .execute(&mut *self.0)
            .await?;
        Ok(())
    }
}

impl PgStore {
    #[must_use]
    pub const fn new(db: PgPool) -> Self {
        Self { db }
    }

    /// Takes the run lock if no other instance holds it.
    ///
    /// # Errors
    ///
    /// Fails if the database can't be reached.
    pub async fn try_lock(&self) -> Result<Option<RunLock>, StoreError> {
        let mut connection = self.db.acquire().await?;
        let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock($1)")
            .bind(RUN_LOCK_KEY)
            .fetch_one(&mut *connection)
            .await?;
        Ok(locked.then_some(RunLock(connection)))
    }
}

#[derive(sqlx::FromRow)]
struct Row {
    source_id: String,
    status: Status,
    ncp_object_id: Option<String>,
    synced_hash: Option<String>,
    attempted_hash: Option<String>,
    pending_op: Option<Op>,
    pending_hash: Option<String>,
    pending_database_id: Option<String>,
    pending_since: Option<DateTime<Utc>>,
    last_error: Option<String>,
    updated_at: DateTime<Utc>,
}

impl From<Row> for Record {
    fn from(row: Row) -> Self {
        let pending = row
            .pending_op
            .zip(row.pending_since)
            .map(|(op, since)| Pending {
                op,
                hash: row.pending_hash,
                database_id: row.pending_database_id,
                since,
            });
        Self {
            source_id: row.source_id,
            status: row.status,
            ncp_object_id: row.ncp_object_id,
            synced_hash: row.synced_hash,
            attempted_hash: row.attempted_hash,
            pending,
            last_error: row.last_error,
            updated_at: row.updated_at,
        }
    }
}

impl Store for PgStore {
    async fn records(&self) -> Result<Vec<Record>, StoreError> {
        let rows: Vec<Row> = sqlx::query_as("SELECT * FROM sync_record ORDER BY source_id")
            .fetch_all(&self.db)
            .await?;
        Ok(rows.into_iter().map(Record::from).collect())
    }

    async fn save(&self, record: &Record, event: Option<&Event>) -> Result<(), StoreError> {
        let pending = record.pending.as_ref();
        let mut tx = self.db.begin().await?;
        sqlx::query(
            "INSERT INTO sync_record (source_id, status, ncp_object_id, synced_hash, attempted_hash, \
                 pending_op, pending_hash, pending_database_id, pending_since, last_error, updated_at) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) \
             ON CONFLICT (source_id) DO UPDATE SET status = $2, ncp_object_id = $3, \
                 synced_hash = $4, attempted_hash = $5, pending_op = $6, pending_hash = $7, \
                 pending_database_id = $8, pending_since = $9, last_error = $10, updated_at = $11",
        )
        .bind(&record.source_id)
        .bind(record.status)
        .bind(&record.ncp_object_id)
        .bind(&record.synced_hash)
        .bind(&record.attempted_hash)
        .bind(pending.map(|p| p.op))
        .bind(pending.and_then(|p| p.hash.as_deref()))
        .bind(pending.and_then(|p| p.database_id.as_deref()))
        .bind(pending.map(|p| p.since))
        .bind(&record.last_error)
        .bind(record.updated_at)
        .execute(&mut *tx)
        .await?;
        if let Some(event) = event {
            sqlx::query(
                "INSERT INTO sync_event (source_id, op, outcome, ncp_object_id, database_id, \
                     correlation_id, error, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
            )
            .bind(&event.source_id)
            .bind(event.op)
            .bind(event.outcome)
            .bind(&event.ncp_object_id)
            .bind(&event.database_id)
            .bind(&event.correlation_id)
            .bind(&event.error)
            .bind(event.at)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}

/// An in-memory [`Store`], for tests. Cheap to clone; clones share their contents.
#[derive(Debug, Clone, Default)]
pub struct MemoryStore {
    inner: Arc<Mutex<MemoryInner>>,
}

#[derive(Debug, Default)]
struct MemoryInner {
    records: BTreeMap<String, Record>,
    events: Vec<Event>,
}

impl MemoryStore {
    /// Every event, oldest first.
    #[must_use]
    pub fn events(&self) -> Vec<Event> {
        self.lock().events.clone()
    }

    /// One record, if there is one.
    #[must_use]
    pub fn record(&self, source_id: &str) -> Option<Record> {
        self.lock().records.get(source_id).cloned()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, MemoryInner> {
        // Nothing holding the lock can panic halfway through an update.
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Store for MemoryStore {
    fn records(&self) -> impl Future<Output = Result<Vec<Record>, StoreError>> + Send {
        std::future::ready(Ok(self.lock().records.values().cloned().collect()))
    }

    fn save(
        &self,
        record: &Record,
        event: Option<&Event>,
    ) -> impl Future<Output = Result<(), StoreError>> + Send {
        let mut inner = self.lock();
        inner
            .records
            .insert(record.source_id.clone(), record.clone());
        inner.events.extend(event.cloned());
        drop(inner);
        std::future::ready(Ok(()))
    }
}
