//! Keeps the [`TripleStore`] in sync with what's stored in Postgres.
//!
//! The triple store is a derived, rebuildable index: every graph it holds is loaded from a
//! document already durably stored in Postgres (a resource's `rdf_document`, or a metadata
//! schema family's current-latest `metadata_schema_versions.shacl_document`), named after that
//! row's id. Nothing here is itself a source of truth.

use sqlx::PgPool;
use triple_store::TripleStore;
use uuid::Uuid;

#[must_use]
pub fn metadata_schema_graph_iri(id: Uuid) -> String {
    format!("urn:fair-data-point:metadata-schemas:{id}")
}

const RESOURCE_GRAPH_PREFIX: &str = "urn:fair-data-point:resources:";

#[must_use]
pub fn resource_graph_iri(id: Uuid) -> String {
    format!("{RESOURCE_GRAPH_PREFIX}{id}")
}

/// The resource a graph holds, or `None` for a graph that is not a resource's (a schema's).
#[must_use]
pub fn resource_id_from_graph_iri(graph_iri: &str) -> Option<Uuid> {
    graph_iri
        .strip_prefix(RESOURCE_GRAPH_PREFIX)
        .and_then(|id| id.parse().ok())
}

/// Backfills the triple store from every row already in Postgres.
///
/// Only called at startup, and only when the store is empty (a fresh volume, or one that was
/// wiped) — an intact store is assumed to already be in sync, since every write goes through
/// both [`crate::resources::submit`]/[`crate::schema_versions::release`] and this store together.
///
/// # Errors
///
/// Returns an error if a database query fails or a stored document fails to load into the triple
/// store.
pub async fn reindex_all(triple_store: &TripleStore, db: &PgPool) -> Result<(), anyhow::Error> {
    let schemas: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT schema_id, shacl_document FROM metadata_schema_versions WHERE latest",
    )
    .fetch_all(db)
    .await?;
    for (schema_id, document) in schemas {
        triple_store.load_turtle(&metadata_schema_graph_iri(schema_id), &document)?;
    }

    let resources: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, rdf_document FROM resources")
        .fetch_all(db)
        .await?;
    for (id, document) in resources {
        triple_store.load_turtle(&resource_graph_iri(id), &document)?;
    }

    Ok(())
}

/// Computes `target_classes` for any `metadata_schema_versions` row that doesn't have it yet.
///
/// These are rows backfilled by the `0004_metadata_schema_versioning` migration from before this
/// column existed, which can't be computed from raw SQL. Safe to run on every boot — rows
/// already correctly computed (a non-empty array) are left untouched — unlike `reindex_all`,
/// which only runs against a fully empty store.
///
/// # Errors
///
/// Returns an error if a database query fails or a stored `shacl_document` fails to parse.
pub async fn backfill_target_classes(db: &PgPool) -> Result<(), anyhow::Error> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, shacl_document FROM metadata_schema_versions WHERE target_classes = '{}'",
    )
    .fetch_all(db)
    .await?;
    for (id, document) in rows {
        let target_classes = shacl_validation::target_classes(&document)?;
        sqlx::query("UPDATE metadata_schema_versions SET target_classes = $1 WHERE id = $2")
            .bind(target_classes)
            .bind(id)
            .execute(db)
            .await?;
    }
    Ok(())
}

/// Computes `content_hash` for any `metadata_schema_versions` row that doesn't have it yet.
///
/// These are rows backfilled by the `0007_metadata_schema_version_content_hash` migration from
/// before this column existed, which can't be computed from raw SQL — same reasoning and pattern
/// as [`backfill_target_classes`], just keyed on the empty-string sentinel instead of `'{}'`
/// since an empty string can never be a real hash (always `sha256:<hex>`).
///
/// # Errors
///
/// Returns an error if a database query fails or a stored `shacl_document` fails to parse.
pub async fn backfill_content_hash(db: &PgPool) -> Result<(), anyhow::Error> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, shacl_document FROM metadata_schema_versions WHERE content_hash = ''",
    )
    .fetch_all(db)
    .await?;
    for (id, document) in rows {
        let content_hash = shacl_validation::canonical_hash(&document)?;
        sqlx::query("UPDATE metadata_schema_versions SET content_hash = $1 WHERE id = $2")
            .bind(content_hash)
            .bind(id)
            .execute(db)
            .await?;
    }
    Ok(())
}
