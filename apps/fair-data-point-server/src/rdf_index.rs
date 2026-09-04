//! Keeps the [`TripleStore`] in sync with what's stored in Postgres.
//!
//! The triple store is a derived, rebuildable index: every graph it holds is loaded verbatim
//! from a `shacl_document`/`rdf_document` column already durably stored in Postgres, named after
//! that row's id. Nothing here is itself a source of truth.

use sqlx::PgPool;
use triple_store::TripleStore;
use uuid::Uuid;

pub fn metadata_schema_graph_iri(id: Uuid) -> String {
    format!("urn:fair-data-point:metadata-schemas:{id}")
}

pub fn resource_graph_iri(id: Uuid) -> String {
    format!("urn:fair-data-point:resources:{id}")
}

/// Backfills the triple store from every row already in Postgres.
///
/// Only called at startup, and only when the store is empty (a fresh volume, or one that was
/// wiped) — an intact store is assumed to already be in sync, since every write goes through
/// both [`crate::metadata_schemas::create`]/[`crate::resources::submit`] and this store together.
pub async fn reindex_all(triple_store: &TripleStore, db: &PgPool) -> Result<(), anyhow::Error> {
    let schemas: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT id, shacl_document FROM metadata_schemas")
            .fetch_all(db)
            .await?;
    for (id, document) in schemas {
        triple_store.load_turtle(&metadata_schema_graph_iri(id), &document)?;
    }

    let resources: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, rdf_document FROM resources")
        .fetch_all(db)
        .await?;
    for (id, document) in resources {
        triple_store.load_turtle(&resource_graph_iri(id), &document)?;
    }

    Ok(())
}
