use auth_core::Principal;
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use shacl_validation::ShaclValidator;
use sqlx::{Postgres, QueryBuilder};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::audit::{self, AuditAction, Change, RecordKind};
use crate::dto::CreatedId;
use crate::error::{ApiErrorBody, AppError};
use crate::paging::PageRequest;
use crate::resource_summary::like_pattern;
use crate::resources::SortDirection;
use crate::schema_composition;
use crate::schema_policy;
use crate::visibility;

#[derive(sqlx::FromRow)]
struct MetadataSchemaRow {
    id: Uuid,
    label: String,
    version: String,
    shacl_document: String,
    target_classes: Vec<String>,
    abstract_schema: bool,
    extend_schema_ids: Vec<Uuid>,
    created_at: DateTime<Utc>,
    resource_count: i64,
    created_by: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MetadataSchemaSummary {
    id: Uuid,
    label: String,
    version: String,
    target_classes: Vec<String>,
    abstract_schema: bool,
    /// The schemas this one extends, so a new draft can start from the same composition.
    extend_schema_ids: Vec<Uuid>,
    created_at: DateTime<Utc>,
    /// How many resources have ever been submitted against this schema family (any of its
    /// released versions) — not just its current-latest one.
    resource_count: i64,
    /// Who created the schema: absent for one that predates the record of it, and for a caller who
    /// is not signed in (a username is personal data).
    created_by: Option<String>,
}

impl MetadataSchemaSummary {
    /// The summary of `row` as `viewer` may see it: who created it only for someone signed in
    /// (see [`visibility`]).
    fn of(row: &MetadataSchemaRow, viewer: Option<&Principal>) -> Self {
        Self {
            id: row.id,
            label: row.label.clone(),
            version: row.version.clone(),
            target_classes: row.target_classes.clone(),
            abstract_schema: row.abstract_schema,
            extend_schema_ids: row.extend_schema_ids.clone(),
            created_at: row.created_at,
            resource_count: row.resource_count,
            created_by: visibility::person_for(viewer, row.created_by.as_ref()),
        }
    }
}

// Ends right before any `WHERE` a caller adds - `GROUP_BY` below (needed once `resource_count`
// is an aggregate) comes after that, so this can't include it up front the way a plain filter
// clause could.
const LATEST_VERSION_JOIN: &str = "SELECT ms.id, msv.label, msv.version, msv.shacl_document, \
     msv.target_classes, msv.abstract_schema, msv.extend_schema_ids, ms.created_at, \
     ms.created_by, COUNT(DISTINCT rms.resource_id) AS resource_count \
     FROM metadata_schemas ms \
     JOIN metadata_schema_versions msv ON msv.schema_id = ms.id AND msv.latest \
     LEFT JOIN metadata_schema_versions all_msv ON all_msv.schema_id = ms.id \
     LEFT JOIN resource_metadata_schemas rms ON rms.metadata_schema_version_id = all_msv.id";

// `COUNT(DISTINCT rms.resource_id)`, not `COUNT(*)`, in the SELECT above is what makes a schema
// with zero resources correctly count as 0 rather than 1 (from the outer-joined null row), and
// avoids double-counting a resource linked to more than one of the family's released versions -
// this GROUP BY just needs every other selected column so that COUNT is the only aggregate.
const GROUP_BY: &str = " GROUP BY ms.id, msv.label, msv.version, msv.shacl_document, \
     msv.target_classes, msv.abstract_schema, msv.extend_schema_ids, ms.created_at, ms.created_by";

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateMetadataSchemaRequest {
    label: String,
    shacl_document: String,
    #[serde(default)]
    abstract_schema: bool,
    #[serde(default)]
    extend_schema_ids: Vec<Uuid>,
}

/// Creates a new schema family with its initial open draft. Unlike every other endpoint in this
/// server, this takes a JSON body rather than a raw-Turtle body plus query params — there are now
/// more structured fields than a single label, and the reference implementation's own equivalent
/// endpoint is JSON-in too.
#[utoipa::path(
    post,
    path = "/metadata-schemas",
    operation_id = "create_metadata_schema",
    request_body = CreateMetadataSchemaRequest,
    responses(
        (status = StatusCode::CREATED, body = CreatedId),
        (status = StatusCode::FORBIDDEN, description = "Only schema curators and admins create schemas", body = ApiErrorBody),
    )
)]
pub async fn create(
    State(state): State<AppState>,
    principal: Principal,
    Json(request): Json<CreateMetadataSchemaRequest>,
) -> Result<impl IntoResponse, AppError> {
    // A refused create has no schema id yet, which the nil id says. Its name stays empty: the
    // label is whatever the refused person sent, not something this FDP holds.
    audit::refuse_unless(
        &state.db,
        &principal,
        schema_policy::require_curator(&principal),
        Change::new(
            AuditAction::SchemaCreated,
            RecordKind::Schema,
            Uuid::nil(),
            None,
        ),
    )
    .await?;
    ShaclValidator::from_turtle(&request.shacl_document).map_err(AppError::InvalidInput)?;
    schema_composition::require_shapes(
        &request.shacl_document,
        request.abstract_schema,
        &request.extend_schema_ids,
    )?;

    let schema_id = Uuid::new_v4();
    schema_composition::resolve_current_extends(
        &state,
        &request.extend_schema_ids,
        Some(schema_id),
    )
    .await?;

    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT INTO metadata_schemas (id, created_by) VALUES ($1, $2)")
        .bind(schema_id)
        .bind(&principal.display_name)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO metadata_schema_drafts \
         (schema_id, label, shacl_document, abstract_schema, extend_schema_ids) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(schema_id)
    .bind(&request.label)
    .bind(&request.shacl_document)
    .bind(request.abstract_schema)
    .bind(&request.extend_schema_ids)
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        &principal,
        &Change::new(
            AuditAction::SchemaCreated,
            RecordKind::Schema,
            schema_id,
            Some(request.label.clone()),
        ),
    )
    .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(CreatedId { id: schema_id })))
}

/// What a list of schemas can be ordered by.
#[derive(Debug, Clone, Copy, Default, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SchemaSort {
    /// The schema's label, ignoring case.
    #[default]
    Label,
    /// When the schema was first created.
    Created,
    /// How many resources conform to it.
    Resources,
}

impl SchemaSort {
    /// The direction a reader expects when none is asked for: labels A to Z, the rest biggest or
    /// newest first.
    const fn default_direction(self) -> SortDirection {
        match self {
            Self::Label => SortDirection::Asc,
            Self::Created | Self::Resources => SortDirection::Desc,
        }
    }

    /// The `ORDER BY` clause, built from fixed text only, ending in the id so the order is total
    /// and a page boundary never reshuffles between requests.
    fn order_by(self, direction: Option<SortDirection>) -> &'static str {
        let direction = direction.unwrap_or_else(|| self.default_direction());
        match (self, direction) {
            (Self::Label, SortDirection::Asc) => " ORDER BY LOWER(msv.label) ASC, ms.id",
            (Self::Label, SortDirection::Desc) => " ORDER BY LOWER(msv.label) DESC, ms.id",
            (Self::Created, SortDirection::Asc) => " ORDER BY ms.created_at ASC, ms.id",
            (Self::Created, SortDirection::Desc) => " ORDER BY ms.created_at DESC, ms.id",
            (Self::Resources, SortDirection::Asc) => {
                " ORDER BY resource_count ASC, LOWER(msv.label), ms.id"
            }
            (Self::Resources, SortDirection::Desc) => {
                " ORDER BY resource_count DESC, LOWER(msv.label), ms.id"
            }
        }
    }
}

/// The most schemas `ids` may name at once, which is also the most a page can hold.
const MAX_IDS: usize = 100;

/// The longest text a search may carry, in characters.
const MAX_SEARCH_CHARS: usize = 200;

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Case-insensitive text matched against a schema's label and its target classes.
    q: Option<String>,
    /// Comma-separated schema ids: only these. Absent or empty means unrestricted. How a page's
    /// worth of known schemas (the ones a record is linked to, say) are named without fetching
    /// the rest.
    ids: Option<String>,
    /// What the list is ordered by. Absent means `label`.
    #[param(inline)]
    sort: Option<SchemaSort>,
    /// Which way `sort` runs. Absent means A to Z for `label`, otherwise biggest or newest first.
    #[param(inline)]
    direction: Option<SortDirection>,
    /// The page to return, counting from 1. Absent means the first.
    page: Option<u32>,
    /// How many schemas a page holds, at most 100. Absent means 25.
    page_size: Option<u32>,
}

/// One page of schemas, and how many there are in all.
#[derive(Debug, Serialize, ToSchema)]
pub struct MetadataSchemaPage {
    items: Vec<MetadataSchemaSummary>,
    /// How many schemas match across every page.
    total: i64,
    page: u32,
    page_size: u32,
}

/// What narrows a list of schemas.
struct SchemaFilter {
    text: Option<String>,
    ids: Vec<Uuid>,
}

impl SchemaFilter {
    fn new(text: Option<&str>, ids: Option<&str>) -> Result<Self, AppError> {
        let text = text.map(str::trim).filter(|text| !text.is_empty());
        if text.is_some_and(|text| text.chars().count() > MAX_SEARCH_CHARS) {
            return Err(AppError::InvalidRequest(format!(
                "q can be at most {MAX_SEARCH_CHARS} characters"
            )));
        }
        let ids: Vec<Uuid> = ids
            .map(str::trim)
            .filter(|ids| !ids.is_empty())
            .map(|ids| {
                ids.split(',')
                    .map(|id| {
                        id.trim().parse::<Uuid>().map_err(|_| {
                            AppError::InvalidRequest(format!("{id} is not a schema id"))
                        })
                    })
                    .collect::<Result<_, _>>()
            })
            .transpose()?
            .unwrap_or_default();
        if ids.len() > MAX_IDS {
            return Err(AppError::InvalidRequest(format!(
                "ids can name at most {MAX_IDS} schemas"
            )));
        }
        Ok(Self {
            text: text.map(str::to_owned),
            ids,
        })
    }

    /// Appends the conditions to a query over `ms` and its latest version `msv` that already
    /// holds a `WHERE`.
    fn push(&self, query: &mut QueryBuilder<Postgres>) {
        if let Some(text) = &self.text {
            let pattern = like_pattern(text);
            query.push(" AND (msv.label ILIKE ");
            query.push_bind(pattern.clone());
            query.push(
                " OR EXISTS (SELECT 1 FROM unnest(msv.target_classes) AS target_class \
                 WHERE target_class ILIKE ",
            );
            query.push_bind(pattern);
            query.push("))");
        }
        if !self.ids.is_empty() {
            query.push(" AND ms.id = ANY(");
            query.push_bind(self.ids.clone());
            query.push(")");
        }
    }
}

/// Lists the schemas, one page at a time, by the label and target classes they match, in the
/// requested order.
#[utoipa::path(
    get,
    path = "/metadata-schemas",
    operation_id = "list_metadata_schemas",
    params(ListQuery),
    responses((status = StatusCode::OK, body = MetadataSchemaPage)),
    security((), ("bearerAuth" = []))
)]
pub async fn list(
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
    viewer: Option<Principal>,
) -> Result<Json<MetadataSchemaPage>, AppError> {
    let page = PageRequest::new(query.page, query.page_size)?;
    let filter = SchemaFilter::new(query.q.as_deref(), query.ids.as_deref())?;

    let mut count: QueryBuilder<Postgres> = QueryBuilder::new(
        "SELECT COUNT(*) FROM metadata_schemas ms \
         JOIN metadata_schema_versions msv ON msv.schema_id = ms.id AND msv.latest WHERE TRUE",
    );
    filter.push(&mut count);
    let total: i64 = count.build_query_scalar().fetch_one(&state.db).await?;

    let mut rows_query: QueryBuilder<Postgres> =
        QueryBuilder::new(format!("{LATEST_VERSION_JOIN} WHERE TRUE"));
    filter.push(&mut rows_query);
    rows_query.push(GROUP_BY);
    rows_query.push(query.sort.unwrap_or_default().order_by(query.direction));
    rows_query.push(" LIMIT ");
    rows_query.push_bind(page.limit());
    rows_query.push(" OFFSET ");
    rows_query.push_bind(page.offset());
    let rows: Vec<MetadataSchemaRow> = rows_query.build_query_as().fetch_all(&state.db).await?;

    Ok(Json(MetadataSchemaPage {
        items: rows
            .iter()
            .map(|row| MetadataSchemaSummary::of(row, viewer.as_ref()))
            .collect(),
        total,
        page: page.page(),
        page_size: page.page_size(),
    }))
}

#[utoipa::path(
    get,
    path = "/metadata-schemas/{id}",
    operation_id = "get_metadata_schema",
    responses((status = StatusCode::OK, body = MetadataSchemaSummary, content_type = "application/json")),
    security((), ("bearerAuth" = []))
)]
pub async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: axum::http::HeaderMap,
    viewer: Option<Principal>,
) -> Result<Response, AppError> {
    let query = format!("{LATEST_VERSION_JOIN} WHERE ms.id = $1{GROUP_BY}");
    let row: MetadataSchemaRow = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)?;

    rdf_negotiation::negotiate(
        &headers,
        &row.shacl_document,
        || MetadataSchemaSummary::of(&row, viewer.as_ref()),
        AppError::CorruptStoredSchema,
    )
}

/// The shapes a *new* submission to `schema_id` is actually validated against right now: the
/// family's current latest version merged with whatever it extends (see
/// [`schema_composition::resolve_validation_shacl`]). Deliberately a separate endpoint from
/// `get_one`'s Turtle representation, which returns only this schema's *own* declared shape (so
/// an extending schema's detail page shows just its own contribution, not what it inherits) —
/// this one is what `fair-data-point-client`'s generated resource form fetches, so fields for
/// inherited properties (e.g. a base shape's required `dct:title`) actually appear instead of
/// only surfacing as an opaque validation failure on submit. No fixed JSON body (there's no
/// single schema for "arbitrary merged shapes"), so registered as a plain route rather than
/// through `routes!()`/`utoipa::path`, matching `preview`'s existing precedent below.
pub async fn get_effective_shacl(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: axum::http::HeaderMap,
) -> Result<Response, AppError> {
    let (_version_id, merged) = schema_composition::resolve_validation_shacl(&state, id).await?;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, AppError::CorruptStoredSchema)
}

#[derive(Debug, Deserialize)]
pub struct PreviewRequest {
    schema_ids: Vec<Uuid>,
}

/// Merges the current-latest versions of an arbitrary set of published schemas (and whatever
/// they transitively extend), without needing an existing draft. Mirrors the reference
/// implementation's `/preview`.
pub async fn preview(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
    Json(request): Json<PreviewRequest>,
) -> Result<Response, AppError> {
    let resolved =
        schema_composition::resolve_current_extends(&state, &request.schema_ids, None).await?;
    let merged = schema_composition::merge_versions(&state, &resolved).await?;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, AppError::CorruptStoredSchema)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn labels_default_to_a_to_z_and_the_rest_to_biggest_or_newest_first() {
        assert!(
            SchemaSort::Label
                .order_by(None)
                .contains("LOWER(msv.label) ASC")
        );
        assert!(
            SchemaSort::Created
                .order_by(None)
                .contains("ms.created_at DESC")
        );
        assert!(
            SchemaSort::Resources
                .order_by(None)
                .contains("resource_count DESC")
        );
    }

    #[test]
    fn an_explicit_direction_overrides_the_default() {
        assert!(
            SchemaSort::Label
                .order_by(Some(SortDirection::Desc))
                .contains("LOWER(msv.label) DESC")
        );
        assert!(
            SchemaSort::Created
                .order_by(Some(SortDirection::Asc))
                .contains("ms.created_at ASC")
        );
    }

    #[test]
    fn every_ordering_ends_in_the_id_so_pages_never_reshuffle() {
        for sort in [
            SchemaSort::Label,
            SchemaSort::Created,
            SchemaSort::Resources,
        ] {
            for direction in [None, Some(SortDirection::Asc), Some(SortDirection::Desc)] {
                assert!(
                    sort.order_by(direction).ends_with(", ms.id"),
                    "{sort:?} {direction:?}"
                );
            }
        }
    }

    #[test]
    fn a_filter_reads_text_and_ids() {
        let id = Uuid::new_v4();
        let other = Uuid::new_v4();
        let filter =
            SchemaFilter::new(Some("  dcat "), Some(&format!("{id}, {other}"))).expect("valid");
        assert_eq!(filter.text.as_deref(), Some("dcat"));
        assert_eq!(filter.ids, vec![id, other]);
    }

    #[test]
    fn blank_text_and_ids_narrow_nothing() {
        let filter = SchemaFilter::new(Some("   "), Some("")).expect("valid");
        assert!(filter.text.is_none());
        assert!(filter.ids.is_empty());
    }

    #[test]
    fn a_filter_refuses_what_it_cannot_read() {
        assert!(SchemaFilter::new(None, Some("not-an-id")).is_err());
        assert!(SchemaFilter::new(Some(&"x".repeat(MAX_SEARCH_CHARS + 1)), None).is_err());
        let too_many = vec![Uuid::new_v4().to_string(); MAX_IDS + 1].join(",");
        assert!(SchemaFilter::new(None, Some(&too_many)).is_err());
    }

    #[test]
    fn the_conditions_are_bound_parameters_never_written_into_the_sql() {
        let filter =
            SchemaFilter::new(Some("x'; DROP TABLE metadata_schemas; --"), None).expect("valid");
        let mut query: QueryBuilder<Postgres> = QueryBuilder::new("SELECT 1 WHERE TRUE");
        filter.push(&mut query);
        let sql = query.sql().as_str().to_owned();
        assert!(!sql.contains("DROP"));
        assert!(sql.contains("msv.label ILIKE $1"));
        assert!(sql.contains("target_class ILIKE $2"));
    }
}
