//! Resolving and merging a metadata schema's `extend_schema_ids` composition graph.
//!
//! Shared by `metadata_schemas.rs`, `schema_drafts.rs`, `schema_versions.rs`, and `resources.rs`.
//! See the plan/design note in `metadata_schemas.rs` for why `extend_schema_ids` resolution is
//! frozen at release time (`resolved_extend_version_ids`) rather than re-resolved dynamically on
//! every validation: [`resolve_current_extends`] is the *only* place "whichever version is
//! currently latest" resolution happens, and it only ever runs against freshly-authored
//! `extend_schema_ids` — never against an already-released version's frozen set.

use std::collections::{HashSet, VecDeque};

use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;

#[derive(sqlx::FromRow, Debug, Clone)]
pub struct SchemaVersionRow {
    pub id: Uuid,
    #[allow(dead_code)] // not read yet, kept for symmetry with the row's actual columns
    pub schema_id: Uuid,
    pub version: String,
    pub label: String,
    pub shacl_document: String,
    pub target_classes: Vec<String>,
    pub content_hash: String,
    pub abstract_schema: bool,
    pub extend_schema_ids: Vec<Uuid>,
    pub resolved_extend_version_ids: Vec<Uuid>,
    #[allow(dead_code)] // not read yet: callers ask for the latest version, or for one by id
    pub latest: bool,
    pub released_by: Option<String>,
    pub created_at: DateTime<Utc>,
}

const VERSION_COLUMNS: &str = "id, schema_id, version, label, shacl_document, target_classes, \
     content_hash, abstract_schema, extend_schema_ids, resolved_extend_version_ids, latest, \
     released_by, created_at";

pub async fn fetch_latest_version(
    state: &AppState,
    schema_id: Uuid,
) -> Result<Option<SchemaVersionRow>, AppError> {
    let query = format!(
        "SELECT {VERSION_COLUMNS} FROM metadata_schema_versions WHERE schema_id = $1 AND latest"
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(schema_id)
        .fetch_optional(&state.db)
        .await?)
}

/// Walks `extend_schema_ids` transitively, resolving each referenced family to *its current*
/// latest version. `self_schema_id`, when given, seeds the visited-set so a cyclic configuration
/// that loops back to the family being checked (a draft or release in progress, not yet visible
/// to its own query) is still caught, not just a cycle among the extended families themselves.
///
/// # Errors
///
/// Returns [`AppError::InvalidRequest`] if any referenced family has no released version, or if
/// the same family id is reachable more than once in the closure (a cycle) — checked the moment
/// *any* already-visited id reappears anywhere in the walk, not just `self_schema_id`.
pub async fn resolve_current_extends(
    state: &AppState,
    extend_schema_ids: &[Uuid],
    self_schema_id: Option<Uuid>,
) -> Result<Vec<Uuid>, AppError> {
    let mut visited: HashSet<Uuid> = HashSet::new();
    if let Some(id) = self_schema_id {
        visited.insert(id);
    }

    let mut queue: VecDeque<Uuid> = VecDeque::new();
    for &id in extend_schema_ids {
        if !visited.insert(id) {
            return Err(cycle_error(id));
        }
        queue.push_back(id);
    }

    let mut resolved = Vec::new();
    while let Some(family_id) = queue.pop_front() {
        let version = fetch_latest_version(state, family_id)
            .await?
            .ok_or_else(|| {
                AppError::InvalidRequest(format!(
                    "extended schema {family_id} has no released version"
                ))
            })?;
        resolved.push(version.id);
        for &next in &version.extend_schema_ids {
            if !visited.insert(next) {
                return Err(cycle_error(next));
            }
            queue.push_back(next);
        }
    }
    Ok(resolved)
}

/// Rejects a schema document that would describe nothing: no shape with a target class, in a
/// schema that is neither abstract (a base other schemas extend, whose shapes need no class) nor
/// extending another (whose shapes carry the classes). Valid Turtle alone is not a schema: a
/// wrong file would otherwise be accepted, and could be released.
pub fn require_shapes(
    shacl_document: &str,
    abstract_schema: bool,
    extend_schema_ids: &[Uuid],
) -> Result<(), AppError> {
    if abstract_schema || !extend_schema_ids.is_empty() {
        return Ok(());
    }
    let target_classes =
        shacl_validation::target_classes(shacl_document).map_err(AppError::InvalidInput)?;
    if target_classes.is_empty() {
        return Err(AppError::InvalidRequest(
            "this SHACL document declares no shape with an sh:targetClass, so a resource could not \
             be described with it; add a sh:NodeShape with a sh:targetClass, or mark the schema \
             as abstract"
                .to_owned(),
        ));
    }
    Ok(())
}

fn cycle_error(schema_id: Uuid) -> AppError {
    AppError::InvalidRequest(format!(
        "cyclic extend_schema_ids: schema {schema_id} is reachable more than once in the \
         extends closure"
    ))
}

/// Fetches every listed version's `shacl_document` and merges them via
/// [`shacl_validation::merge_turtle`]. A merge failure here means a previously-released (and
/// therefore already-validated) stored document has become unparseable, a server-side invariant
/// violation rather than a client input error — mapped to [`AppError::CorruptStoredSchema`],
/// matching the existing precedent for a stored schema that fails to re-parse.
pub async fn fetch_documents(
    state: &AppState,
    version_ids: &[Uuid],
) -> Result<Vec<String>, AppError> {
    let mut documents = Vec::with_capacity(version_ids.len());
    for &id in version_ids {
        let document: String =
            sqlx::query_scalar("SELECT shacl_document FROM metadata_schema_versions WHERE id = $1")
                .bind(id)
                .fetch_optional(&state.db)
                .await?
                .ok_or_else(|| {
                    AppError::InvalidRequest(format!("schema version {id} not found"))
                })?;
        documents.push(document);
    }
    Ok(documents)
}

pub async fn merge_versions(state: &AppState, version_ids: &[Uuid]) -> Result<String, AppError> {
    let documents = fetch_documents(state, version_ids).await?;
    let refs: Vec<&str> = documents.iter().map(String::as_str).collect();
    shacl_validation::merge_turtle(&refs).map_err(AppError::CorruptStoredSchema)
}

/// The merged shapes a *new* submission to `schema_id` should validate against right now: the
/// family's current latest version, merged with its already-frozen `resolved_extend_version_ids`
/// (no graph walk needed — that resolution work already happened once, at that version's
/// release). Returns the latest version's own id alongside the merged text, for the caller to
/// stamp onto `resources.metadata_schema_version_id`.
///
/// # Errors
///
/// Returns [`AppError::NotFound`] if `schema_id` has no released version.
pub async fn resolve_validation_shacl(
    state: &AppState,
    schema_id: Uuid,
) -> Result<(Uuid, String), AppError> {
    let latest = fetch_latest_version(state, schema_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let merged = merge_with_extends(state, &latest).await?;
    Ok((latest.id, merged))
}

/// The merged shapes of one specific released version of `schema_id`, merged with what *that*
/// version extended when it was released (its frozen `resolved_extend_version_ids`), not with
/// whatever is latest now. What a resource already linked to `version_id` is re-checked against
/// when its content is edited: the record stays on the version it conforms to, and moving it to a
/// newer one is a separate, explicit step (`resources::link_schema`).
///
/// # Errors
///
/// Returns [`AppError::NotFound`] if `version_id` is not a released version of `schema_id`.
pub async fn resolve_version_validation_shacl(
    state: &AppState,
    schema_id: Uuid,
    version_id: Uuid,
) -> Result<String, AppError> {
    let query = format!(
        "SELECT {VERSION_COLUMNS} FROM metadata_schema_versions WHERE schema_id = $1 AND id = $2"
    );
    let version: SchemaVersionRow = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(schema_id)
        .bind(version_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)?;
    merge_with_extends(state, &version).await
}

/// The merged shapes of several released versions at once, each with what it was frozen to
/// extend at release: what a resource linked to all of them is checked against together, and so
/// what its edit form is built from. Every version is used as released; a version two of them
/// extend is merged once. Empty when `version_ids` is empty.
///
/// # Errors
///
/// Returns [`AppError::CorruptStoredSchema`] if a stored version no longer parses.
pub async fn merge_released_versions(
    state: &AppState,
    version_ids: &[Uuid],
) -> Result<String, AppError> {
    let extends: Vec<Vec<Uuid>> = sqlx::query_scalar(
        "SELECT resolved_extend_version_ids FROM metadata_schema_versions WHERE id = ANY($1)",
    )
    .bind(version_ids)
    .fetch_all(&state.db)
    .await?;
    let mut all: Vec<Uuid> = version_ids.to_vec();
    all.extend(extends.into_iter().flatten());
    let mut seen = HashSet::new();
    all.retain(|id| seen.insert(*id));
    merge_versions(state, &all).await
}

/// `version`'s own shapes merged with the versions it was frozen to extend at release.
async fn merge_with_extends(
    state: &AppState,
    version: &SchemaVersionRow,
) -> Result<String, AppError> {
    let mut version_ids = vec![version.id];
    version_ids.extend(version.resolved_extend_version_ids.iter().copied());
    merge_versions(state, &version_ids).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const WITH_CLASS: &str = "@prefix sh: <http://www.w3.org/ns/shacl#> . \
        <urn:s> a sh:NodeShape ; sh:targetClass <urn:Thing> .";
    const NO_CLASS: &str = "@prefix sh: <http://www.w3.org/ns/shacl#> . \
        <urn:s> a sh:NodeShape .";
    const NO_SHAPES: &str = "<urn:x> <urn:p> \"hello\" .";

    #[test]
    fn accepts_a_document_with_a_target_class() {
        assert!(require_shapes(WITH_CLASS, false, &[]).is_ok());
    }

    #[test]
    fn rejects_valid_turtle_with_no_shapes() {
        assert!(matches!(
            require_shapes(NO_SHAPES, false, &[]),
            Err(AppError::InvalidRequest(_))
        ));
    }

    #[test]
    fn rejects_shapes_with_no_target_class() {
        assert!(matches!(
            require_shapes(NO_CLASS, false, &[]),
            Err(AppError::InvalidRequest(_))
        ));
    }

    #[test]
    fn lets_an_abstract_schema_or_one_that_extends_another_have_no_class_of_its_own() {
        assert!(require_shapes(NO_CLASS, true, &[]).is_ok());
        assert!(require_shapes(NO_CLASS, false, &[Uuid::new_v4()]).is_ok());
    }
}
