//! Who changed what, and when: the audit log admins read through `GET /api/audit-log`.
//!
//! Every write handler records its change with [`record`], on the same transaction as the change
//! itself, so a change never commits without its entry and an entry never outlives a change that
//! was rolled back. A write refused with a `403` is recorded with [`refused`] instead, on a
//! connection of its own, since the change's own transaction is abandoned.
//!
//! What an entry keeps is deliberately little (see the `0012_users_and_audit_log` migration): who,
//! when, which action, which record and its name at the time, and for an edit the *names* of the
//! fields that changed. Never their old or new values, which would copy a record's content
//! (contact names, emails) into the log. The person is a row in `users`, keyed by the identity
//! provider's `sub` and holding only their current username; no email, no roles.
//!
//! Reads are not logged, and neither are sign-ins: those happen in Keycloak, whose own event log
//! is switched on in the realm file.

use std::collections::{BTreeMap, BTreeSet};
use std::str::FromStr;
use std::time::Duration;

use auth_core::{AuthzError, Principal};
use chrono::{DateTime, Days, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::error::AppError;
use crate::resource_fields::FieldValue;

/// A name read back (from the database or a URL) that no variant has.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("unknown name: {0}")]
pub struct UnknownName(String);

/// Declares an enum whose variants are stored and sent as fixed snake-case names, each written
/// once: the database column's `CHECK` list must hold the same names (a test reads the migration
/// to make sure), and `serde`, [`FromStr`] and `as_str` all use this one spelling.
macro_rules! named_enum {
    (
        $(#[$meta:meta])*
        $name:ident { $($(#[$variant_meta:meta])* $variant:ident => $text:literal),+ $(,)? }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
        // `utoipa` reads the enum-wide rule, not each variant's `rename` below (which `serde`
        // uses); a test checks the two give the same names.
        #[serde(rename_all = "snake_case")]
        pub enum $name {
            $($(#[$variant_meta])* #[serde(rename = $text)] $variant),+
        }

        impl $name {
            /// Every variant, in declaration order.
            pub const ALL: [Self; [$($text),+].len()] = [$(Self::$variant),+];

            /// The name this variant is stored and sent as.
            #[must_use]
            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }
        }

        impl FromStr for $name {
            type Err = UnknownName;

            fn from_str(name: &str) -> Result<Self, Self::Err> {
                match name {
                    $($text => Ok(Self::$variant),)+
                    _ => Err(UnknownName(name.to_owned())),
                }
            }
        }
    };
}

named_enum! {
    /// What someone did, or tried to do.
    AuditAction {
        /// Created a published record.
        ResourceCreated => "resource_created",
        /// Created a draft record.
        ResourceDraftCreated => "resource_draft_created",
        /// Changed a record's document.
        ResourceUpdated => "resource_updated",
        /// Published a draft record.
        ResourcePublished => "resource_published",
        /// Linked a record to a schema.
        ResourceSchemaLinked => "resource_schema_linked",
        /// Removed a record's link to a schema.
        ResourceSchemaUnlinked => "resource_schema_unlinked",
        /// Created a schema.
        SchemaCreated => "schema_created",
        /// Opened a draft of a schema's next version.
        SchemaDraftCreated => "schema_draft_created",
        /// Changed a schema's draft.
        SchemaDraftUpdated => "schema_draft_updated",
        /// Discarded a schema's draft.
        SchemaDraftDiscarded => "schema_draft_discarded",
        /// Released a schema's draft as a new version.
        SchemaVersionReleased => "schema_version_released",
    }
}

named_enum! {
    /// Whether the action happened or was refused.
    Outcome {
        /// The change was made.
        Done => "done",
        /// The person was not allowed to make it (a `403`).
        Refused => "refused",
    }
}

named_enum! {
    /// What kind of record an entry is about.
    RecordKind {
        /// A metadata record (`resources`).
        Resource => "resource",
        /// A metadata schema (`metadata_schemas`).
        Schema => "schema",
    }
}

/// One change, as a handler describes it before it is recorded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub action: AuditAction,
    pub kind: RecordKind,
    pub record_id: Uuid,
    /// The record's name (a title, a schema label) at the time, when it has one.
    pub record_name: Option<String>,
    /// For an edit, the names of the fields it changed; empty otherwise.
    pub changed_fields: Vec<String>,
}

impl Change {
    #[must_use]
    pub const fn new(
        action: AuditAction,
        kind: RecordKind,
        record_id: Uuid,
        record_name: Option<String>,
    ) -> Self {
        Self {
            action,
            kind,
            record_id,
            record_name,
            changed_fields: Vec::new(),
        }
    }

    #[must_use]
    pub fn with_changed_fields(mut self, changed_fields: Vec<String>) -> Self {
        self.changed_fields = changed_fields;
        self
    }
}

/// Records a change that was made, on the connection (the transaction) that made it.
///
/// # Errors
///
/// Returns the database error if the person or the entry could not be written; the caller's
/// transaction then fails with it, and the change is not committed.
pub async fn record(
    conn: &mut PgConnection,
    who: &Principal,
    change: &Change,
) -> Result<(), sqlx::Error> {
    insert(conn, who, change, Outcome::Done).await
}

/// Records a write that `who` was refused, then answers with the refusal.
///
/// Recorded in a transaction of its own, since the change's transaction is abandoned. If the
/// record cannot be written the refusal is still the answer: the failure goes to the log (without
/// the person), not to the caller.
pub async fn refused(db: &PgPool, who: &Principal, change: Change, error: AuthzError) -> AppError {
    let written = async {
        let mut tx = db.begin().await?;
        insert(&mut tx, who, &change, Outcome::Refused).await?;
        tx.commit().await
    }
    .await;
    if let Err(failure) = written {
        tracing::error!(
            error = %failure,
            action = change.action.as_str(),
            "could not record a refused write"
        );
    }
    AppError::Forbidden(error)
}

/// Passes a policy's `allowed` through, or records the refusal of `change` and answers with it.
///
/// # Errors
///
/// Returns [`AppError::Forbidden`] when `allowed` is a refusal.
pub async fn refuse_unless(
    db: &PgPool,
    who: &Principal,
    allowed: Result<(), AuthzError>,
    change: Change,
) -> Result<(), AppError> {
    match allowed {
        Ok(()) => Ok(()),
        Err(error) => Err(refused(db, who, change, error).await),
    }
}

/// The longest record name an entry keeps, in characters. A name is there to recognise the record
/// by; a longer one is cut, so no request can make an entry arbitrarily large.
pub const MAX_RECORD_NAME_CHARS: usize = 200;

/// `name`, cut to [`MAX_RECORD_NAME_CHARS`] on a character boundary.
#[must_use]
pub fn bounded_name(name: &str) -> String {
    name.chars().take(MAX_RECORD_NAME_CHARS).collect()
}

async fn insert(
    conn: &mut PgConnection,
    who: &Principal,
    change: &Change,
    outcome: Outcome,
) -> Result<(), sqlx::Error> {
    let user_id: Uuid = sqlx::query_scalar(
        "INSERT INTO users (subject, display_name) VALUES ($1, $2) \
         ON CONFLICT (subject) DO UPDATE \
         SET display_name = EXCLUDED.display_name, last_seen_at = now() \
         RETURNING id",
    )
    .bind(&who.subject)
    .bind(&who.display_name)
    .fetch_one(&mut *conn)
    .await?;
    sqlx::query(
        "INSERT INTO audit_entries \
         (user_id, action, outcome, record_kind, record_id, record_name, changed_fields) \
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(user_id)
    .bind(change.action.as_str())
    .bind(outcome.as_str())
    .bind(change.kind.as_str())
    .bind(change.record_id)
    .bind(change.record_name.as_deref().map(bounded_name))
    .bind(&change.changed_fields)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// How often the retention purge runs.
pub const PURGE_INTERVAL: Duration = Duration::from_hours(1);

/// How much the retention purge removed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PurgeCount {
    pub entries: u64,
    pub users: u64,
}

/// Reads `AUDIT_LOG_RETENTION_DAYS`: a whole number of days, at least one.
///
/// # Errors
///
/// Returns a message saying what the value must be.
pub fn parse_retention_days(raw: &str) -> Result<u32, String> {
    match raw.trim().parse::<u32>() {
        Ok(days) if days >= 1 => Ok(days),
        _ => Err(format!(
            "AUDIT_LOG_RETENTION_DAYS must be a whole number of days, at least 1 (got {raw:?})"
        )),
    }
}

/// The moment before which entries are past a retention of `days`, counted back from `now`.
#[must_use]
pub fn retention_cutoff(now: DateTime<Utc>, days: u32) -> DateTime<Utc> {
    // A retention longer than the calendar reaches back keeps everything.
    now.checked_sub_days(Days::new(u64::from(days)))
        .unwrap_or(DateTime::<Utc>::MIN_UTC)
}

/// Removes the entries from before `cutoff`, then everyone no remaining entry refers to: a person
/// is kept only as long as something in the log is about them.
///
/// # Errors
///
/// Returns the database error; nothing is removed then.
pub async fn purge(db: &PgPool, cutoff: DateTime<Utc>) -> Result<PurgeCount, sqlx::Error> {
    let mut tx = db.begin().await?;
    let entries = sqlx::query("DELETE FROM audit_entries WHERE occurred_at < $1")
        .bind(cutoff)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    let users = sqlx::query(
        "DELETE FROM users u \
         WHERE NOT EXISTS (SELECT 1 FROM audit_entries e WHERE e.user_id = u.id)",
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    tx.commit().await?;
    Ok(PurgeCount { entries, users })
}

/// The names of the fields whose values differ between two readings of a record, sorted: fields
/// that were added, removed, or hold a different set of values. Only names, never the values.
#[must_use]
pub fn changed_fields(before: &[FieldValue], after: &[FieldValue]) -> Vec<String> {
    let before = by_field(before);
    let after = by_field(after);
    before
        .keys()
        .chain(after.keys())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .filter(|field| before.get(*field) != after.get(*field))
        .map(|field| (*field).to_owned())
        .collect()
}

fn by_field(values: &[FieldValue]) -> BTreeMap<&str, BTreeSet<&str>> {
    let mut fields: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for value in values {
        fields
            .entry(value.field.as_str())
            .or_default()
            .insert(value.value.as_str());
    }
    fields
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::str::FromStr;

    use super::*;
    use crate::resource_fields::FieldValue;

    const MIGRATION: &str = include_str!("../migrations/0012_users_and_audit_log.sql");

    fn value(field: &str, value: &str) -> FieldValue {
        FieldValue {
            field: field.to_owned(),
            value: value.to_owned(),
            date: None,
            number: None,
        }
    }

    #[test]
    fn changed_fields_names_a_field_whose_values_differ() {
        let before = [value("title", "A"), value("license", "X")];
        let after = [value("title", "B"), value("license", "X")];
        assert_eq!(changed_fields(&before, &after), ["title"]);
    }

    #[test]
    fn changed_fields_names_added_and_removed_fields() {
        let before = [value("title", "A")];
        let after = [value("keyword", "k")];
        assert_eq!(changed_fields(&before, &after), ["keyword", "title"]);
    }

    #[test]
    fn changed_fields_is_empty_for_the_same_values_in_another_order() {
        let before = [value("keyword", "a"), value("keyword", "b")];
        let after = [value("keyword", "b"), value("keyword", "a")];
        assert!(changed_fields(&before, &after).is_empty());
    }

    #[test]
    fn every_action_name_is_allowed_by_the_migration() {
        for action in AuditAction::ALL {
            assert!(
                MIGRATION.contains(&format!("'{}'", action.as_str())),
                "{action:?}"
            );
        }
        for outcome in [Outcome::Done, Outcome::Refused] {
            assert!(
                MIGRATION.contains(&format!("'{}'", outcome.as_str())),
                "{outcome:?}"
            );
        }
        for kind in [RecordKind::Resource, RecordKind::Schema] {
            assert!(
                MIGRATION.contains(&format!("'{}'", kind.as_str())),
                "{kind:?}"
            );
        }
    }

    /// The names the `OpenAPI` document gives a type's values, in order.
    fn documented<T: utoipa::PartialSchema>() -> Vec<String> {
        let schema = serde_json::to_value(T::schema()).expect("a schema");
        schema["enum"]
            .as_array()
            .expect("an enum")
            .iter()
            .map(|name| name.as_str().expect("a name").to_owned())
            .collect()
    }

    #[test]
    fn the_api_documents_and_sends_the_stored_names() {
        let names = |all: &[&str]| {
            all.iter()
                .map(|name| (*name).to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            documented::<AuditAction>(),
            names(&AuditAction::ALL.map(AuditAction::as_str))
        );
        assert_eq!(
            documented::<Outcome>(),
            names(&Outcome::ALL.map(Outcome::as_str))
        );
        assert_eq!(
            documented::<RecordKind>(),
            names(&RecordKind::ALL.map(RecordKind::as_str))
        );
        for action in AuditAction::ALL {
            assert_eq!(
                serde_json::to_value(action).expect("serialize"),
                action.as_str()
            );
        }
    }

    #[test]
    fn the_cutoff_is_that_many_days_back() {
        let now: DateTime<Utc> = "2026-03-31T12:00:00Z".parse().expect("a time");
        let expected: DateTime<Utc> = "2026-03-01T12:00:00Z".parse().expect("a time");
        assert_eq!(retention_cutoff(now, 30), expected);
    }

    #[test]
    fn retention_must_be_a_whole_number_of_days_from_one() {
        assert_eq!(parse_retention_days("730"), Ok(730));
        assert!(parse_retention_days("0").is_err());
        assert!(parse_retention_days("-1").is_err());
        assert!(parse_retention_days("a year").is_err());
    }

    #[test]
    fn a_record_name_is_capped_on_a_character_boundary() {
        let long = "é".repeat(MAX_RECORD_NAME_CHARS + 10);
        let capped = bounded_name(&long);
        assert_eq!(capped.chars().count(), MAX_RECORD_NAME_CHARS);
        assert_eq!(bounded_name("short"), "short");
    }

    #[test]
    fn action_names_round_trip() {
        for action in AuditAction::ALL {
            assert_eq!(AuditAction::from_str(action.as_str()), Ok(action));
        }
        assert_eq!(Outcome::from_str("refused"), Ok(Outcome::Refused));
        assert_eq!(RecordKind::from_str("schema"), Ok(RecordKind::Schema));
        assert!(AuditAction::from_str("resource_exploded").is_err());
    }
}
