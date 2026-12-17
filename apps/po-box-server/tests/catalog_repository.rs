//! What every [`CatalogRepository`] must do, run against both implementations: the in-memory one
//! the server's other tests use, and the Postgres one the server runs on. One set of checks, so the
//! stand-in cannot drift from the real thing.
//!
//! The Postgres half needs a Postgres it may create a database on: set `DATABASE_URL` (an account
//! that can create databases, such as the local `postgres` one) and run
//! `cargo test -p po-box-server --test catalog_repository -- --ignored`
//! (`pnpm nx run po-box-server:test-postgres`). Each test makes a database of its own and drops it
//! again, so nothing is left behind.

// A failed expectation is how a test fails.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{str::FromStr, sync::Arc};

use po_box_server::{
    catalog_loader::{CatalogLoadError, catalog_from_rows, load_catalog, seed_rows},
    catalog_postgres::PgCatalogRepository,
    catalog_repository::{CatalogRepository, CatalogRow, MemoryCatalogRepository},
    products::{ProductCatalog, ProductKind},
};
use serde_json::json;
use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgPoolOptions},
};
use uuid::Uuid;

fn row(id: &str, kind: ProductKind, position: i32) -> CatalogRow {
    let entry = match kind {
        ProductKind::Product => json!({
            "id": id, "name": id, "summary": "s", "description": "d",
            "jira_projects": [{"project_key": "IMPL"}]
        }),
        ProductKind::Project => json!({
            "id": id, "name": id, "summary": "s", "description": "d",
            "jira_projects": [{"project_key": "IMPL"}],
            "products": [{"id": format!("{id}-web"), "name": "Web", "description": "d",
                          "context": {"repo": "acme/web", "paths": ["README.md"]}}]
        }),
    };
    CatalogRow {
        id: id.to_owned(),
        kind,
        position,
        entry,
    }
}

fn three_rows() -> Vec<CatalogRow> {
    vec![
        row("gamma", ProductKind::Project, 0),
        row("alpha", ProductKind::Product, 1),
        row("beta", ProductKind::Product, 2),
    ]
}

fn ids(catalog: &ProductCatalog) -> Vec<String> {
    catalog.all().iter().map(|p| p.id.clone()).collect()
}

async fn nothing_is_stored_at_first(repository: &dyn CatalogRepository) {
    assert!(repository.rows().await.unwrap().is_empty());
}

async fn seeding_stores_every_row_and_reads_them_back_by_position(
    repository: &dyn CatalogRepository,
) {
    // Handed over out of order: the repository, not the caller, orders them.
    let mut rows = three_rows();
    rows.reverse();

    assert!(repository.seed(rows).await.unwrap());

    assert_eq!(repository.rows().await.unwrap(), three_rows());
}

async fn seeding_a_second_time_changes_nothing_and_says_so(repository: &dyn CatalogRepository) {
    assert!(repository.seed(three_rows()).await.unwrap());

    let other = vec![row("other", ProductKind::Product, 0)];
    assert!(!repository.seed(other).await.unwrap());

    assert_eq!(repository.rows().await.unwrap(), three_rows());
}

async fn two_seeds_at_once_store_exactly_one(repository: Arc<dyn CatalogRepository>) {
    let first = Arc::clone(&repository);
    let second = Arc::clone(&repository);
    let (a, b) = tokio::join!(
        tokio::spawn(async move {
            first
                .seed(vec![row("first", ProductKind::Product, 0)])
                .await
                .unwrap()
        }),
        tokio::spawn(async move {
            second
                .seed(vec![row("second", ProductKind::Product, 0)])
                .await
                .unwrap()
        }),
    );

    // One won, one found the winner's rows; either way exactly one row is stored.
    assert_ne!(a.unwrap(), b.unwrap());
    assert_eq!(repository.rows().await.unwrap().len(), 1);
}

async fn an_entry_comes_back_exactly_as_it_was_stored(repository: &dyn CatalogRepository) {
    let mut original = row("alpha", ProductKind::Product, 0);
    original.entry = json!({
        "id": "alpha", "name": "Ünïcode ✓ \"quoted\"", "summary": "s", "description": "line\nbreak",
        "jira_projects": [{"project_key": "IMPL"}, {"project_key": "IMG"}]
    });
    repository.seed(vec![original.clone()]).await.unwrap();

    assert_eq!(repository.rows().await.unwrap(), vec![original]);
}

async fn the_catalog_built_from_stored_rows_has_projects_first(repository: &dyn CatalogRepository) {
    repository.seed(three_rows()).await.unwrap();

    let catalog = catalog_from_rows(&repository.rows().await.unwrap()).unwrap();

    assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
}

async fn loading_the_committed_seed_file_round_trips_through_the_repository(
    repository: &dyn CatalogRepository,
) {
    let seed = include_str!("../products.json");
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(file.path(), seed).unwrap();

    let first = load_catalog(repository, file.path()).await.unwrap();
    // The second start-up never opens the seed file.
    let second = load_catalog(repository, std::path::Path::new("/not/opened"))
        .await
        .unwrap();

    assert_eq!(first.all().len(), seed_rows(seed).unwrap().len());
    assert_eq!(ids(&first), ids(&second));
}

async fn a_seed_that_is_wrong_is_refused_before_anything_is_stored(
    repository: &dyn CatalogRepository,
) {
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(file.path(), r#"{"products": []}"#).unwrap();

    let error = load_catalog(repository, file.path()).await.unwrap_err();

    assert!(matches!(error, CatalogLoadError::Seed(_)));
    assert!(repository.rows().await.unwrap().is_empty());
}

async fn a_row_whose_id_differs_from_its_entrys_is_refused(repository: &dyn CatalogRepository) {
    let mut wrong = row("alpha", ProductKind::Product, 0);
    wrong.entry["id"] = json!("not-alpha");

    let result = repository.seed(vec![wrong]).await;

    assert!(result.is_err(), "the column and the document must agree");
    assert!(repository.rows().await.unwrap().is_empty());
}

async fn a_row_whose_entry_has_no_text_id_is_refused_and_stores_nothing(
    repository: &dyn CatalogRepository,
) {
    // `entry ->> 'id'` of these is NULL or not the row's id as text, which a bare `CHECK (a = b)`
    // lets through when it is NULL.
    let mut without = row("alpha", ProductKind::Product, 0);
    without.entry.as_object_mut().unwrap().remove("id");
    let mut numeric = row("5", ProductKind::Product, 0);
    numeric.entry["id"] = json!(5);
    let mut scalar = row("beta", ProductKind::Product, 0);
    scalar.entry = json!("beta");

    for wrong in [without, numeric, scalar] {
        let result = repository.seed(vec![wrong.clone()]).await;

        assert!(result.is_err(), "{:?} must be refused", wrong.entry);
        assert!(repository.rows().await.unwrap().is_empty());
    }
}

async fn a_project_and_a_product_may_use_the_same_position(repository: &dyn CatalogRepository) {
    // Positions order each kind's list; the two lists do not share a numbering.
    let rows = vec![
        row("gamma", ProductKind::Project, 0),
        row("alpha", ProductKind::Product, 0),
    ];

    assert!(repository.seed(rows).await.unwrap());

    assert_eq!(repository.rows().await.unwrap().len(), 2);
}

async fn a_seed_with_two_rows_at_one_position_is_refused_and_stores_no_row_at_all(
    repository: &dyn CatalogRepository,
) {
    let rows = vec![
        row("alpha", ProductKind::Product, 0),
        row("beta", ProductKind::Product, 0),
    ];

    let result = repository.seed(rows).await;

    assert!(result.is_err());
    // The first of the two did not stay behind: a seed is stored whole or not at all.
    assert!(repository.rows().await.unwrap().is_empty());
}

async fn a_seed_with_one_id_twice_is_refused_and_stores_no_row_at_all(
    repository: &dyn CatalogRepository,
) {
    let rows = vec![
        row("alpha", ProductKind::Product, 0),
        row("alpha", ProductKind::Product, 1),
    ];

    let result = repository.seed(rows).await;

    assert!(result.is_err());
    assert!(repository.rows().await.unwrap().is_empty());
}

/// Runs each check against the in-memory repository (always) and against Postgres (ignored unless
/// `DATABASE_URL` is set and `--ignored` is given).
macro_rules! contract {
    ($($check:ident),+ $(,)?) => {
        mod memory {
            use super::*;
            $(
                #[tokio::test]
                async fn $check() {
                    super::$check(&MemoryCatalogRepository::default()).await;
                }
            )+
        }
        mod postgres {
            use super::*;
            $(
                #[tokio::test]
                #[ignore = "needs Postgres: set DATABASE_URL"]
                async fn $check() {
                    TestDatabase::run(|pool| async move {
                        super::$check(&PgCatalogRepository::new(pool)).await;
                    })
                    .await;
                }
            )+
        }
    };
}

contract!(
    nothing_is_stored_at_first,
    seeding_stores_every_row_and_reads_them_back_by_position,
    seeding_a_second_time_changes_nothing_and_says_so,
    an_entry_comes_back_exactly_as_it_was_stored,
    the_catalog_built_from_stored_rows_has_projects_first,
    loading_the_committed_seed_file_round_trips_through_the_repository,
    a_seed_that_is_wrong_is_refused_before_anything_is_stored,
    a_row_whose_id_differs_from_its_entrys_is_refused,
    a_row_whose_entry_has_no_text_id_is_refused_and_stores_nothing,
    a_project_and_a_product_may_use_the_same_position,
    a_seed_with_two_rows_at_one_position_is_refused_and_stores_no_row_at_all,
    a_seed_with_one_id_twice_is_refused_and_stores_no_row_at_all,
);

#[tokio::test]
async fn two_seeds_at_once_store_exactly_one_in_memory() {
    two_seeds_at_once_store_exactly_one(Arc::new(MemoryCatalogRepository::default())).await;
}

// --- Postgres only: concurrency across connections ------------------------------------------

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn two_seeds_at_once_store_exactly_one_in_postgres() {
    TestDatabase::run(|pool| async move {
        two_seeds_at_once_store_exactly_one(Arc::new(PgCatalogRepository::new(pool))).await;
    })
    .await;
}

/// A database made for one test, with the server's migrations applied, and dropped again after.
struct TestDatabase {
    pool: PgPool,
    admin: PgPool,
    name: String,
}

impl TestDatabase {
    /// Runs `check` against a fresh database and drops the database afterwards, also when the
    /// check fails: it runs in its own task so that its panic is caught, the database is dropped,
    /// and only then is the panic raised again for the test to fail with. Otherwise every red run
    /// would leave a `po_box_test_*` database behind on the shared server.
    async fn run<F, Fut>(check: F)
    where
        F: FnOnce(PgPool) -> Fut,
        Fut: std::future::Future<Output = ()> + Send + 'static,
    {
        let database = Self::create().await;
        let outcome = tokio::spawn(check(database.pool.clone())).await;
        database.drop().await;
        if let Err(error) = outcome {
            std::panic::resume_unwind(error.into_panic());
        }
    }

    async fn create() -> Self {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for this test");
        let options = PgConnectOptions::from_str(&url).expect("a valid DATABASE_URL");
        let admin = PgPoolOptions::new()
            .max_connections(1)
            .connect_with(options.clone())
            .await
            .expect("connect to Postgres");
        let name = format!("po_box_test_{}", Uuid::new_v4().simple());
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE DATABASE {name}")))
            .execute(&admin)
            .await
            .expect("create a database");
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect_with(options.database(&name))
            .await
            .expect("connect to the new database");
        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .expect("apply the migrations");
        Self { pool, admin, name }
    }

    async fn drop(self) {
        self.pool.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP DATABASE {} WITH (FORCE)",
            self.name
        )))
        .execute(&self.admin)
        .await
        .expect("drop the database");
    }
}
