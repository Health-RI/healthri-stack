//! Importing a Turtle file that describes many records: a preview of what it would create, the
//! import itself, and undoing one.
//!
//! What counts as a record comes from the schemas. A class is a *record class* when the latest
//! version of some non-abstract schema targets it (`sh:targetClass`) and no schema embeds it in
//! another shape through `sh:node`: a schema that embeds `foaf:Agent` describes a publisher inside
//! the dataset that has one, while one that merely points at `dcat:Distribution` by IRI says a
//! distribution is a record of its own. [`record_split`] carves the file up around those classes;
//! this module checks each record against the schemas that target its type and saves the ones the
//! person chose, each in its own transaction so one failure never undoes the others.
//!
//! The preview writes nothing and the import never trusts the preview: it reads the same file
//! again and works out the same records, so a record is addressed by its IRI (or its position
//! when it has none) and the file is the only thing both requests agree on.

use std::collections::{HashMap, HashSet};

use auth_core::Principal;
use axum::Json;
use axum::extract::{Path, State};
use serde::{Deserialize, Serialize};
use shacl_validation::{ShaclValidator, ValidationReport};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::record_split::{self, PartCount, RecordRules, Split, SplitError, SplitRecord};
use crate::resource_summary;
use crate::resources::{SchemaValidationResult, insert_resource};
use crate::schema_composition;

/// How many records one file may hold. A preview checks every record against its schemas, so the
/// cost of one request has to be bounded; it is why the plan is not paged.
const MAX_IMPORT_RECORDS: usize = 200;

/// How many problems of one record against one schema the preview lists. The report always says
/// whether the record conforms; this only bounds how much of the detail travels.
const MAX_REPORTED_VIOLATIONS: usize = 10;

const STATE_DRAFT: &str = "draft";
const STATE_PUBLISHED: &str = "published";

/// A non-abstract schema family at its latest version, as far as an import cares.
struct Family {
    schema_id: Uuid,
    label: String,
    target_classes: Vec<String>,
}

#[derive(sqlx::FromRow)]
struct FamilyRow {
    schema_id: Uuid,
    label: String,
    target_classes: Vec<String>,
    shacl_document: String,
}

struct Classes {
    families: Vec<Family>,
    rules: RecordRules,
}

/// Reads the schemas and works out what a record is (see the module doc).
async fn load_classes(state: &AppState) -> Result<Classes, AppError> {
    let rows: Vec<FamilyRow> = sqlx::query_as(
        "SELECT ms.id AS schema_id, msv.label, msv.target_classes, msv.shacl_document \
         FROM metadata_schemas ms \
         JOIN metadata_schema_versions msv ON msv.schema_id = ms.id AND msv.latest \
         WHERE NOT msv.abstract_schema ORDER BY msv.label, ms.id",
    )
    .fetch_all(&state.db)
    .await?;

    let rules = RecordRules::from_schemas(rows.iter().map(|row| row.shacl_document.as_str()))
        .map_err(AppError::CorruptStoredSchema)?;
    let families = rows
        .into_iter()
        .map(|row| Family {
            schema_id: row.schema_id,
            label: row.label,
            target_classes: row.target_classes,
        })
        .collect();
    Ok(Classes { families, rules })
}

/// Splits the text into its records.
fn split_text(turtle: &str, classes: &Classes) -> Result<Split, AppError> {
    record_split::split(turtle, &classes.rules).map_err(|error| match error {
        SplitError::InvalidTurtle(_) => AppError::InvalidFile(error.to_string()),
        SplitError::Serialize(_) => AppError::InvalidFile(format!(
            "A record in this file could not be written out. {error}"
        )),
    })
}

/// Splits the file and refuses one with too many records.
fn split_file(turtle: &str, classes: &Classes) -> Result<Split, AppError> {
    let split = split_text(turtle, classes)?;
    if split.records.len() > MAX_IMPORT_RECORDS {
        return Err(AppError::InvalidFile(format!(
            "This file describes {} records; at most {MAX_IMPORT_RECORDS} can be imported at once. \
             Split the file and import it in parts.",
            split.records.len()
        )));
    }
    Ok(split)
}

fn families_for<'a>(classes: &'a Classes, record: &SplitRecord) -> Vec<&'a Family> {
    classes
        .families
        .iter()
        .filter(|family| {
            family
                .target_classes
                .iter()
                .any(|class| record.types.contains(class))
        })
        .collect()
}

/// The validators of the schemas an import touches, each built once however many records use it.
struct Validators<'a> {
    state: &'a AppState,
    loaded: HashMap<Uuid, (Uuid, ShaclValidator)>,
}

impl<'a> Validators<'a> {
    fn new(state: &'a AppState) -> Self {
        Self {
            state,
            loaded: HashMap::new(),
        }
    }

    /// Checks `record` against the latest version of `schema_id`, returning the version it was
    /// checked against (what a conforming record is linked to) with the result.
    ///
    /// The record is checked together with a typed stand-in for each record it links to, so that a
    /// schema asking for a link to a node of some class (`sh:class`) is satisfied by a link to
    /// another record of this file. What the check says about a stand-in is dropped: that record
    /// is checked on its own.
    async fn check(
        &mut self,
        schema_id: Uuid,
        record: &SplitRecord,
    ) -> Result<(Uuid, SchemaValidationResult), AppError> {
        if !self.loaded.contains_key(&schema_id) {
            let (version_id, shacl) =
                schema_composition::resolve_validation_shacl(self.state, schema_id).await?;
            let validator =
                ShaclValidator::from_turtle(&shacl).map_err(AppError::CorruptStoredSchema)?;
            self.loaded.insert(schema_id, (version_id, validator));
        }
        let (version_id, validator) = &self.loaded[&schema_id];
        let mut report = validator
            .validate_turtle(&record.validation_document)
            .map_err(AppError::InvalidInput)?;
        report
            .violations
            .retain(|violation| !record.linked_records.contains(&violation.focus_node));
        report.conforms = report.violations.is_empty();
        Ok((
            *version_id,
            SchemaValidationResult {
                schema_id,
                conforms: report.conforms,
                report,
            },
        ))
    }
}

/// Published records already describing these IRIs, keyed by IRI.
async fn existing_records(
    state: &AppState,
    iris: &[String],
) -> Result<HashMap<String, ExistingRecord>, AppError> {
    let rows: Vec<(String, Uuid, Option<String>)> = sqlx::query_as(
        "SELECT DISTINCT ON (subject_iri) subject_iri, id, title FROM resources \
         WHERE state = 'published' AND subject_iri = ANY($1) \
         ORDER BY subject_iri, created_at, id",
    )
    .bind(iris)
    .fetch_all(&state.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(iri, id, title)| (iri, ExistingRecord { id, title }))
        .collect())
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ExistingRecord {
    id: Uuid,
    title: Option<String>,
}

/// Where one record stands before anything is saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RecordStatus {
    /// Conforms to every schema that targets its type.
    Ready,
    /// Does not conform to at least one of them.
    Invalid,
    /// No schema targets its type, so there is nothing to check it against.
    NoSchema,
    /// A published record already describes this IRI.
    AlreadyExists,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SchemaCheck {
    schema_id: Uuid,
    label: String,
    conforms: bool,
    /// How many problems the record has against this schema.
    violation_count: usize,
    /// The first of them.
    report: ValidationReport,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PlannedRecord {
    /// What addresses this record when importing: its IRI, or `#<n>` when it has none.
    key: String,
    iri: Option<String>,
    title: Option<String>,
    description: Option<String>,
    types: Vec<String>,
    status: RecordStatus,
    /// The published record that already describes this IRI, when `status` is `already_exists`.
    existing: Option<ExistingRecord>,
    /// One result per schema whose target classes include one of the record's types.
    checks: Vec<SchemaCheck>,
    /// What comes with the record, by class.
    parts: Vec<PartCount>,
    /// How many of those parts other records of this file carry a copy of as well.
    shared_parts: usize,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ImportPlan {
    /// At most [`MAX_IMPORT_RECORDS`], in the order the file describes them.
    records: Vec<PlannedRecord>,
    /// Described nodes that no record reaches, which an import therefore leaves out.
    unused_parts: Vec<PartCount>,
}

fn violation_summary(mut report: ValidationReport) -> (usize, ValidationReport) {
    let count = report.violations.len();
    report.violations.truncate(MAX_REPORTED_VIOLATIONS);
    (count, report)
}

/// Reads a Turtle file and says which records it holds and whether each would be accepted, without
/// saving anything.
#[utoipa::path(
    post,
    path = "/resources/import/preview",
    operation_id = "preview_resource_import",
    request_body(content = String, content_type = "text/turtle"),
    responses((status = axum::http::StatusCode::OK, body = ImportPlan))
)]
pub async fn preview(
    State(state): State<AppState>,
    turtle: String,
) -> Result<Json<ImportPlan>, AppError> {
    let classes = load_classes(&state).await?;
    let split = split_file(&turtle, &classes)?;
    let iris: Vec<String> = split
        .records
        .iter()
        .filter(|record| !record.key.starts_with('#'))
        .map(|record| record.key.clone())
        .collect();
    let existing = existing_records(&state, &iris).await?;

    let mut validators = Validators::new(&state);
    let mut records = Vec::with_capacity(split.records.len());
    for record in &split.records {
        let summary = resource_summary::derive(&record.document);
        let mut checks = Vec::new();
        for family in families_for(&classes, record) {
            let (_, result) = validators.check(family.schema_id, record).await?;
            let (violation_count, report) = violation_summary(result.report);
            checks.push(SchemaCheck {
                schema_id: family.schema_id,
                label: family.label.clone(),
                conforms: result.conforms,
                violation_count,
                report,
            });
        }
        let existing = existing.get(&record.key);
        let status = if existing.is_some() {
            RecordStatus::AlreadyExists
        } else if checks.is_empty() {
            RecordStatus::NoSchema
        } else if checks.iter().all(|check| check.conforms) {
            RecordStatus::Ready
        } else {
            RecordStatus::Invalid
        };
        records.push(PlannedRecord {
            key: record.key.clone(),
            iri: summary.subject_iri,
            title: summary.title,
            description: summary.description,
            types: record.types.clone(),
            status,
            existing: existing.map(|found| ExistingRecord {
                id: found.id,
                title: found.title.clone(),
            }),
            checks,
            parts: record.parts.clone(),
            shared_parts: record.shared_parts,
        });
    }
    Ok(Json(ImportPlan {
        records,
        unused_parts: split.unused_parts,
    }))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ImportOutline {
    /// How many records the text holds, however many an import would accept.
    record_count: usize,
}

/// Counts the records a Turtle text holds without checking or saving any. Cheap enough to ask
/// while someone types, so the form can notice that what is being written is several records.
#[utoipa::path(
    post,
    path = "/resources/import/outline",
    operation_id = "outline_resource_import",
    request_body(content = String, content_type = "text/turtle"),
    responses((status = axum::http::StatusCode::OK, body = ImportOutline))
)]
pub async fn outline(
    State(state): State<AppState>,
    turtle: String,
) -> Result<Json<ImportOutline>, AppError> {
    let classes = load_classes(&state).await?;
    let split = split_text(&turtle, &classes)?;
    Ok(Json(ImportOutline {
        record_count: split.records.len(),
    }))
}

#[derive(Debug, Clone, Copy, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ImportState {
    Draft,
    Published,
}

impl ImportState {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Draft => STATE_DRAFT,
            Self::Published => STATE_PUBLISHED,
        }
    }
}

/// What the person decided about one record.
#[derive(Debug, Deserialize, ToSchema)]
pub struct ImportChoice {
    /// The `key` the preview gave the record.
    key: String,
    /// The schemas to check the record against and link it to when it conforms.
    schema_ids: Vec<Uuid>,
    /// Save the record although it does not conform to every schema. It is then always a draft,
    /// and linked only to the schemas it does conform to.
    #[serde(default)]
    anyway: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ImportRequest {
    /// The same file the preview was made from.
    turtle: String,
    /// Whether the records that conform are published or kept as drafts.
    state: ImportState,
    /// The records to import; every other record in the file is left out.
    records: Vec<ImportChoice>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OutcomeKind {
    Created,
    /// A published record already describes this IRI.
    AlreadyExists,
    /// Does not conform to a chosen schema, or a chosen schema does not exist.
    Invalid,
    /// The file has no record with this key.
    UnknownRecord,
    /// Something went wrong on the server; nothing of this record was saved.
    Failed,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RecordOutcome {
    key: String,
    title: Option<String>,
    outcome: OutcomeKind,
    /// The new record, when it was created.
    id: Option<Uuid>,
    /// `draft` or `published`, when it was created.
    state: Option<String>,
    message: Option<String>,
}

impl RecordOutcome {
    const fn new(key: String, title: Option<String>, outcome: OutcomeKind) -> Self {
        Self {
            key,
            title,
            outcome,
            id: None,
            state: None,
            message: None,
        }
    }

    fn with_message(mut self, message: impl Into<String>) -> Self {
        self.message = Some(message.into());
        self
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ImportResult {
    /// Names this import, for [`discard`].
    batch_id: Uuid,
    /// One per chosen record, in the order they were chosen.
    outcomes: Vec<RecordOutcome>,
}

/// Saves the records of a Turtle file the person chose. Each record is its own transaction: one
/// that cannot be saved is reported and the others are still saved.
#[utoipa::path(
    post,
    path = "/resources/import",
    operation_id = "import_resources",
    request_body = ImportRequest,
    responses((status = axum::http::StatusCode::OK, body = ImportResult))
)]
pub async fn import(
    State(state): State<AppState>,
    principal: Principal,
    Json(request): Json<ImportRequest>,
) -> Result<Json<ImportResult>, AppError> {
    if request.records.len() > MAX_IMPORT_RECORDS {
        return Err(AppError::InvalidRequest(format!(
            "at most {MAX_IMPORT_RECORDS} records can be imported at once"
        )));
    }
    let classes = load_classes(&state).await?;
    let split = split_file(&request.turtle, &classes)?;
    let records: HashMap<&str, &SplitRecord> = split
        .records
        .iter()
        .map(|record| (record.key.as_str(), record))
        .collect();
    let iris: Vec<String> = split
        .records
        .iter()
        .filter(|record| !record.key.starts_with('#'))
        .map(|record| record.key.clone())
        .collect();
    let existing = existing_records(&state, &iris).await?;

    let batch_id = Uuid::new_v4();
    let mut validators = Validators::new(&state);
    let mut outcomes = Vec::with_capacity(request.records.len());
    let mut handled: HashSet<&str> = HashSet::new();
    for choice in &request.records {
        if !handled.insert(choice.key.as_str()) {
            continue;
        }
        let Some(record) = records.get(choice.key.as_str()) else {
            outcomes.push(
                RecordOutcome::new(choice.key.clone(), None, OutcomeKind::UnknownRecord)
                    .with_message("The file has no such record."),
            );
            continue;
        };
        outcomes.push(
            import_one(
                &state,
                &principal,
                &classes,
                &mut validators,
                &existing,
                record,
                choice,
                request.state,
                batch_id,
            )
            .await,
        );
    }
    Ok(Json(ImportResult { batch_id, outcomes }))
}

#[allow(clippy::too_many_arguments)] // each is a distinct input of one record's import
async fn import_one(
    state: &AppState,
    principal: &Principal,
    classes: &Classes,
    validators: &mut Validators<'_>,
    existing: &HashMap<String, ExistingRecord>,
    record: &SplitRecord,
    choice: &ImportChoice,
    requested_state: ImportState,
    batch_id: Uuid,
) -> RecordOutcome {
    let title = resource_summary::derive(&record.document).title;
    let outcome = |kind| RecordOutcome::new(record.key.clone(), title.clone(), kind);

    if let Some(found) = existing.get(&record.key) {
        return outcome(OutcomeKind::AlreadyExists).with_message(format!(
            "Another published record, \"{}\", already describes this IRI.",
            found.title.as_deref().unwrap_or("untitled")
        ));
    }

    let mut schema_ids = choice.schema_ids.clone();
    schema_ids.sort();
    schema_ids.dedup();
    let mut results = Vec::with_capacity(schema_ids.len());
    for schema_id in schema_ids {
        if !classes
            .families
            .iter()
            .any(|family| family.schema_id == schema_id)
        {
            return outcome(OutcomeKind::Invalid)
                .with_message("One of the chosen schemas does not exist.");
        }
        match validators.check(schema_id, record).await {
            Ok(checked) => results.push(checked),
            Err(error) => {
                tracing::error!(%error, "could not check an imported record");
                return outcome(OutcomeKind::Failed)
                    .with_message("The record could not be checked.");
            }
        }
    }

    let failing: Vec<&str> = results
        .iter()
        .filter(|(_, result)| !result.conforms)
        .filter_map(|(_, result)| {
            classes
                .families
                .iter()
                .find(|family| family.schema_id == result.schema_id)
                .map(|family| family.label.as_str())
        })
        .collect();
    if !failing.is_empty() && !choice.anyway {
        return outcome(OutcomeKind::Invalid)
            .with_message(format!("Does not conform to {}.", failing.join(", ")));
    }

    let resource_state = if choice.anyway {
        STATE_DRAFT
    } else {
        requested_state.as_str()
    };
    match insert_resource(
        state,
        principal,
        &record.document,
        &results,
        resource_state,
        Some(batch_id),
    )
    .await
    {
        Ok(id) => {
            let mut created = outcome(OutcomeKind::Created);
            created.id = Some(id);
            created.state = Some(resource_state.to_owned());
            created
        }
        Err(AppError::Conflict(message)) => {
            outcome(OutcomeKind::AlreadyExists).with_message(message)
        }
        Err(error) => {
            tracing::error!(%error, "could not save an imported record");
            outcome(OutcomeKind::Failed).with_message("The record could not be saved.")
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DiscardResult {
    /// Drafts removed.
    deleted: u64,
    /// Records of the import that stay: published ones, and drafts that were edited since.
    kept: u64,
}

/// Removes what one of the caller's own imports created and nobody has touched since: its drafts
/// that were never edited. Published records and edited drafts stay, and the answer says how many.
#[utoipa::path(
    delete,
    path = "/resources/import/{batch_id}",
    operation_id = "discard_resource_import",
    responses(
        (status = axum::http::StatusCode::OK, body = DiscardResult),
        (status = axum::http::StatusCode::NOT_FOUND, body = crate::error::ApiErrorBody),
    )
)]
pub async fn discard(
    State(state): State<AppState>,
    Path(batch_id): Path<Uuid>,
    principal: Principal,
) -> Result<Json<DiscardResult>, AppError> {
    let mut tx = state.db.begin().await?;
    let total: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM resources WHERE import_batch_id = $1 AND owner_subject = $2",
    )
    .bind(batch_id)
    .bind(&principal.subject)
    .fetch_one(&mut *tx)
    .await?;
    if total == 0 {
        return Err(AppError::NotFound);
    }
    let deleted = sqlx::query(
        "DELETE FROM resources WHERE import_batch_id = $1 AND owner_subject = $2 \
         AND state = 'draft' AND updated_at = created_at",
    )
    .bind(batch_id)
    .bind(&principal.subject)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    tx.commit().await?;
    Ok(Json(DiscardResult {
        deleted,
        kept: u64::try_from(total).unwrap_or(0).saturating_sub(deleted),
    }))
}
