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

#[must_use]
pub fn resource_graph_iri(id: Uuid) -> String {
    format!("urn:fair-data-point:resources:{id}")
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
