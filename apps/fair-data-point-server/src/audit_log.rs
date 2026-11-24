//! `GET /api/audit-log`: what admins read of the audit log (see `audit` for what it records).
//!
//! Admins only, enforced here; the client hides the page from anyone else, but that is a
//! convenience. Paged like every list, newest first with the entry id as tie-break so the order is
//! total, and filtered by person (text in their name), action, kind of record and a date range in
//! UTC whose `to` day is included whole.

use std::str::FromStr;

use auth_core::{AuthzError, Principal};
use axum::Json;
use axum::extract::{Query, State};
use chrono::{DateTime, NaiveDate, NaiveTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, QueryBuilder};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::AppState;
use crate::audit::{AuditAction, Outcome, RecordKind};
use crate::error::{ApiErrorBody, AppError};
use crate::paging::{PageQuery, PageRequest};
use crate::resource_summary::like_pattern;

/// The realm role that may read the audit log.
const ROLE_ADMIN: &str = "admin";

/// Allows only admins to read the audit log.
///
/// # Errors
///
/// Returns [`AuthzError::Forbidden`] for anyone without the `admin` role.
pub fn require_admin(principal: &Principal) -> Result<(), AuthzError> {
    if principal.has_role(ROLE_ADMIN) {
        Ok(())
    } else {
        Err(AuthzError::Forbidden)
    }
}

/// Which entries to list. Every filter is optional and they combine.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AuditLogQuery {
    /// Text the person's username contains, ignoring case.
    person: Option<String>,
    action: Option<AuditAction>,
    record_kind: Option<RecordKind>,
    /// The first day to include (UTC).
    from: Option<NaiveDate>,
    /// The last day to include, whole (UTC).
    to: Option<NaiveDate>,
}

/// One entry of the audit log.
#[derive(Debug, Serialize, ToSchema)]
pub struct AuditEntry {
    id: i64,
    occurred_at: DateTime<Utc>,
    /// The person's current username, when Keycloak gave one.
    person: Option<String>,
    action: AuditAction,
    outcome: Outcome,
    record_kind: RecordKind,
    record_id: Uuid,
    /// The record's name when the entry was written.
    record_name: Option<String>,
    /// Whether the record still exists, so the client knows whether to link to it.
    record_exists: bool,
    /// For an edit, the names of the fields it changed.
    changed_fields: Vec<String>,
}

/// One page of the audit log.
#[derive(Debug, Serialize, ToSchema)]
pub struct AuditLogPage {
    items: Vec<AuditEntry>,
    /// How many entries match across every page.
    total: i64,
    page: u32,
    page_size: u32,
}

#[derive(sqlx::FromRow)]
struct EntryRow {
    id: i64,
    occurred_at: DateTime<Utc>,
    person: Option<String>,
    action: String,
    outcome: String,
    record_kind: String,
    record_id: Uuid,
    record_name: Option<String>,
    record_exists: bool,
    changed_fields: Vec<String>,
}

impl TryFrom<EntryRow> for AuditEntry {
    type Error = AppError;

    fn try_from(row: EntryRow) -> Result<Self, AppError> {
        // The columns' CHECK constraints hold exactly these names, so a failure here is a stored
        // row this server cannot have written.
        let corrupt = |error| AppError::Database(sqlx::Error::Decode(Box::new(error)));
        Ok(Self {
            id: row.id,
            occurred_at: row.occurred_at,
            person: row.person,
            action: AuditAction::from_str(&row.action).map_err(corrupt)?,
            outcome: Outcome::from_str(&row.outcome).map_err(corrupt)?,
            record_kind: RecordKind::from_str(&row.record_kind).map_err(corrupt)?,
            record_id: row.record_id,
            record_name: row.record_name,
            record_exists: row.record_exists,
            changed_fields: row.changed_fields,
        })
    }
}

/// The filters, checked: a date range that ends before it starts is a mistake worth hearing about,
/// not an empty page.
struct Filter {
    person: Option<String>,
    action: Option<AuditAction>,
    record_kind: Option<RecordKind>,
    from: Option<DateTime<Utc>>,
    /// The first moment *after* the range.
    until: Option<DateTime<Utc>>,
}

impl Filter {
    fn new(query: AuditLogQuery) -> Result<Self, AppError> {
        if let (Some(from), Some(to)) = (query.from, query.to)
            && from > to
        {
            return Err(AppError::InvalidRequest(
                "from must not be after to".to_owned(),
            ));
        }
        let until = query
            .to
            .map(|to| {
                to.succ_opt()
                    .ok_or_else(|| AppError::InvalidRequest("to is out of range".to_owned()))
            })
            .transpose()?;
        Ok(Self {
            person: query.person.filter(|person| !person.trim().is_empty()),
            action: query.action,
            record_kind: query.record_kind,
            from: query.from.map(start_of),
            until: until.map(start_of),
        })
    }

    /// Appends the conditions to a query over `audit_entries e JOIN users u` that holds a `WHERE`.
    fn push(&self, query: &mut QueryBuilder<Postgres>) {
        if let Some(person) = &self.person {
            query.push(" AND u.display_name ILIKE ");
            query.push_bind(like_pattern(person));
        }
        if let Some(action) = self.action {
            query.push(" AND e.action = ");
            query.push_bind(action.as_str());
        }
        if let Some(kind) = self.record_kind {
            query.push(" AND e.record_kind = ");
            query.push_bind(kind.as_str());
        }
        if let Some(from) = self.from {
            query.push(" AND e.occurred_at >= ");
            query.push_bind(from);
        }
        if let Some(until) = self.until {
            query.push(" AND e.occurred_at < ");
            query.push_bind(until);
        }
    }
}

const fn start_of(day: NaiveDate) -> DateTime<Utc> {
    day.and_time(NaiveTime::MIN).and_utc()
}

const FROM_ENTRIES: &str = " FROM audit_entries e JOIN users u ON u.id = e.user_id WHERE true";

/// Lists the audit log, newest first, one page at a time.
#[utoipa::path(
    get,
    path = "/audit-log",
    operation_id = "list_audit_log",
    params(PageQuery, AuditLogQuery),
    responses(
        (status = StatusCode::OK, body = AuditLogPage),
        (status = StatusCode::FORBIDDEN, description = "Only admins read the audit log", body = ApiErrorBody),
    )
)]
pub async fn list(
    State(state): State<AppState>,
    principal: Principal,
    Query(paging): Query<PageQuery>,
    Query(query): Query<AuditLogQuery>,
) -> Result<Json<AuditLogPage>, AppError> {
    require_admin(&principal)?;
    let page: PageRequest = paging.request()?;
    let filter = Filter::new(query)?;

    let mut count = QueryBuilder::new(format!("SELECT COUNT(*){FROM_ENTRIES}"));
    filter.push(&mut count);
    let total: i64 = count.build_query_scalar().fetch_one(&state.db).await?;

    let mut rows = QueryBuilder::new(
        "SELECT e.id, e.occurred_at, u.display_name AS person, e.action, e.outcome, \
         e.record_kind, e.record_id, e.record_name, e.changed_fields, \
         CASE WHEN e.record_kind = ",
    );
    rows.push_bind(RecordKind::Resource.as_str());
    rows.push(
        " THEN EXISTS (SELECT 1 FROM resources r WHERE r.id = e.record_id) \
         ELSE EXISTS (SELECT 1 FROM metadata_schemas s WHERE s.id = e.record_id) \
         END AS record_exists",
    );
    rows.push(FROM_ENTRIES);
    filter.push(&mut rows);
    rows.push(" ORDER BY e.occurred_at DESC, e.id DESC LIMIT ");
    rows.push_bind(page.limit());
    rows.push(" OFFSET ");
    rows.push_bind(page.offset());
    let rows: Vec<EntryRow> = rows.build_query_as().fetch_all(&state.db).await?;

    Ok(Json(AuditLogPage {
        items: rows
            .into_iter()
            .map(AuditEntry::try_from)
            .collect::<Result<_, _>>()?,
        total,
        page: page.page(),
        page_size: page.page_size(),
    }))
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    fn principal(roles: &[&str]) -> Principal {
        Principal {
            subject: "subject".to_owned(),
            display_name: None,
            email: None,
            roles: roles
                .iter()
                .map(|role| (*role).to_owned())
                .collect::<HashSet<_>>(),
        }
    }

    #[test]
    fn an_admin_may_read_the_log() {
        assert!(require_admin(&principal(&["admin"])).is_ok());
    }

    #[test]
    fn a_curator_or_anyone_else_may_not() {
        assert!(require_admin(&principal(&["schema-curator"])).is_err());
        assert!(require_admin(&principal(&[])).is_err());
    }
}
