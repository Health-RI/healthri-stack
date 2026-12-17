//! What every [`CatalogRepository`] must do, run against both implementations: the in-memory one
//! the server's other tests use, and the Postgres one the server runs on. One set of checks, so the
//! stand-in cannot drift from the real thing.
//!
//! The Postgres half needs a Postgres it may create a database on: set `DATABASE_URL` (an account
//! that can create databases, such as the local `postgres` one) and run
//! `cargo test -p po-box-server --test catalog_repository -- --ignored`
//! (`pnpm nx run po-box-server:test-postgres`, which also runs `role_grants`). Each test makes a database of its own and drops it
//! again, so nothing is left behind.

// A failed expectation is how a test fails.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod test_database;

use std::sync::Arc;

use po_box_server::{
    catalog_loader::{catalog_from_rows, load_catalog},
    catalog_postgres::PgCatalogRepository,
    catalog_repository::{
        CatalogRepository, CatalogRow, MemoryCatalogRepository, NewRow, RepositoryError, RowChange,
    },
    product_changes::{ChangeAction, ProductChange},
    products::{ProductCatalog, ProductKind},
};
use serde_json::json;
use test_database::TestDatabase;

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

/// Puts `rows` in the repository the way the server does: one insert after another, each with its
/// record. Nothing fills a repository any other way, so a check that needs rows starts here.
async fn store(repository: &dyn CatalogRepository, rows: Vec<CatalogRow>) {
    for row in rows {
        let change = record(ChangeAction::Added, &row.id, 0);
        repository
            .apply(
                RowChange::Insert(NewRow {
                    id: row.id,
                    kind: row.kind,
                    entry: row.entry,
                }),
                change,
            )
            .await
            .unwrap();
    }
}

/// How many changes are recorded so far. Setting rows up records them too, so a check compares with
/// this before it acts, not with zero.
async fn recorded(repository: &dyn CatalogRepository) -> usize {
    repository.changes(0, 1).await.unwrap().1
}

async fn rows_come_back_in_the_order_they_were_inserted(repository: &dyn CatalogRepository) {
    store(repository, three_rows()).await;

    assert_eq!(repository.rows().await.unwrap(), three_rows());
}

async fn an_entry_comes_back_exactly_as_it_was_stored(repository: &dyn CatalogRepository) {
    let mut original = row("alpha", ProductKind::Product, 0);
    original.entry = json!({
        "id": "alpha", "name": "Ünïcode ✓ \"quoted\"", "summary": "s", "description": "line\nbreak",
        "jira_projects": [{"project_key": "IMPL"}, {"project_key": "IMG"}]
    });
    store(repository, vec![original.clone()]).await;

    assert_eq!(repository.rows().await.unwrap(), vec![original]);
}

async fn the_catalog_built_from_stored_rows_has_projects_first(repository: &dyn CatalogRepository) {
    store(repository, three_rows()).await;

    let catalog = catalog_from_rows(&repository.rows().await.unwrap()).unwrap();

    assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
}

async fn loading_an_empty_repository_gives_an_empty_catalog_and_stores_nothing(
    repository: &dyn CatalogRepository,
) {
    let catalog = load_catalog(repository).await.unwrap();

    assert!(catalog.all().is_empty());
    assert!(repository.rows().await.unwrap().is_empty());
}

async fn loading_what_is_stored_serves_it(repository: &dyn CatalogRepository) {
    store(repository, three_rows()).await;

    let catalog = load_catalog(repository).await.unwrap();

    assert_eq!(ids(&catalog), ["gamma", "alpha", "beta"]);
}

async fn a_row_whose_id_differs_from_its_entrys_is_refused_and_not_recorded(
    repository: &dyn CatalogRepository,
) {
    let mut wrong = new_row("alpha");
    wrong.entry["id"] = json!("not-alpha");

    let result = repository
        .apply(
            RowChange::Insert(wrong),
            record(ChangeAction::Added, "alpha", 0),
        )
        .await;

    assert!(result.is_err(), "the column and the document must agree");
    assert!(repository.rows().await.unwrap().is_empty());
    assert!(repository.changes(0, 10).await.unwrap().0.is_empty());
}

async fn a_row_whose_entry_has_no_text_id_is_refused_and_not_recorded(
    repository: &dyn CatalogRepository,
) {
    // `entry ->> 'id'` of these is NULL, or prints as the row's id although it is a number, which a
    // bare `CHECK (a = b)` lets through when it is NULL.
    let mut without = new_row("alpha");
    without.entry.as_object_mut().unwrap().remove("id");
    let mut numeric = new_row("5");
    numeric.entry["id"] = json!(5);
    let mut scalar = new_row("beta");
    scalar.entry = json!("beta");

    for wrong in [without, numeric, scalar] {
        let id = wrong.id.clone();
        let result = repository
            .apply(
                RowChange::Insert(wrong.clone()),
                record(ChangeAction::Added, &id, 0),
            )
            .await;

        assert!(result.is_err(), "{:?} must be refused", wrong.entry);
        assert!(repository.rows().await.unwrap().is_empty());
        assert!(repository.changes(0, 10).await.unwrap().0.is_empty());
    }
}

fn new_row(id: &str) -> NewRow {
    let row = row(id, ProductKind::Product, 0);
    NewRow {
        id: row.id,
        kind: row.kind,
        entry: row.entry,
    }
}

fn record(action: ChangeAction, id: &str, at: u64) -> ProductChange {
    ProductChange {
        at,
        editor: "acc-1".to_owned(),
        editor_name: Some("Ed Editor".to_owned()),
        action,
        product_id: id.to_owned(),
        product_name: id.to_owned(),
        fields: vec!["name".to_owned(), "description".to_owned()],
    }
}

async fn an_inserted_entry_goes_after_the_others_and_its_record_is_kept(
    repository: &dyn CatalogRepository,
) {
    store(repository, three_rows()).await;
    let recorded_before = recorded(repository).await;

    repository
        .apply(
            RowChange::Insert(new_row("delta")),
            record(ChangeAction::Added, "delta", 10),
        )
        .await
        .unwrap();

    let rows = repository.rows().await.unwrap();
    assert_eq!(
        rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        ["gamma", "alpha", "beta", "delta"]
    );
    assert_eq!(rows[3].position, 3);
    assert_eq!(recorded(repository).await, recorded_before + 1);
}

async fn a_replaced_entry_keeps_its_position_and_may_take_another_id(
    repository: &dyn CatalogRepository,
) {
    store(repository, three_rows()).await;
    let mut replacement = new_row("alpha-two");
    replacement.entry["name"] = json!("Renamed");

    repository
        .apply(
            RowChange::Replace {
                id: "alpha".to_owned(),
                with: replacement,
            },
            record(ChangeAction::Changed, "alpha-two", 10),
        )
        .await
        .unwrap();

    let rows = repository.rows().await.unwrap();
    let renamed = rows.iter().find(|r| r.id == "alpha-two").unwrap();
    assert_eq!(renamed.position, 1);
    assert_eq!(renamed.entry["name"], "Renamed");
    assert!(rows.iter().all(|r| r.id != "alpha"));
}

async fn a_deleted_entry_is_gone_and_the_others_keep_their_positions(
    repository: &dyn CatalogRepository,
) {
    store(repository, three_rows()).await;

    repository
        .apply(
            RowChange::Delete {
                id: "alpha".to_owned(),
            },
            record(ChangeAction::Removed, "alpha", 10),
        )
        .await
        .unwrap();

    let rows = repository.rows().await.unwrap();
    assert_eq!(
        rows.iter()
            .map(|r| (r.id.as_str(), r.position))
            .collect::<Vec<_>>(),
        [("gamma", 0), ("beta", 2)]
    );
}

async fn a_change_to_an_entry_that_is_not_stored_is_refused_and_not_recorded(
    repository: &dyn CatalogRepository,
) {
    store(repository, three_rows()).await;
    let recorded_before = recorded(repository).await;

    let replace = repository
        .apply(
            RowChange::Replace {
                id: "nope".to_owned(),
                with: new_row("nope-two"),
            },
            record(ChangeAction::Changed, "nope-two", 10),
        )
        .await;
    let delete = repository
        .apply(
            RowChange::Delete {
                id: "nope".to_owned(),
            },
            record(ChangeAction::Removed, "nope", 11),
        )
        .await;

    assert!(matches!(replace, Err(RepositoryError::Missing(id)) if id == "nope"));
    assert!(matches!(delete, Err(RepositoryError::Missing(id)) if id == "nope"));
    assert_eq!(repository.rows().await.unwrap(), three_rows());
    assert_eq!(recorded(repository).await, recorded_before);
}

async fn an_id_that_is_stored_already_is_refused_and_neither_stored_nor_recorded(
    repository: &dyn CatalogRepository,
) {
    store(repository, three_rows()).await;
    let recorded_before = recorded(repository).await;

    let insert = repository
        .apply(
            RowChange::Insert(new_row("alpha")),
            record(ChangeAction::Added, "alpha", 10),
        )
        .await;
    let rename = repository
        .apply(
            RowChange::Replace {
                id: "beta".to_owned(),
                with: new_row("alpha"),
            },
            record(ChangeAction::Changed, "alpha", 11),
        )
        .await;

    assert!(matches!(insert, Err(RepositoryError::Conflict(id)) if id == "alpha"));
    assert!(matches!(rename, Err(RepositoryError::Conflict(id)) if id == "alpha"));
    assert_eq!(repository.rows().await.unwrap(), three_rows());
    assert_eq!(recorded(repository).await, recorded_before);
}

async fn recent_changes_come_newest_first_and_no_more_than_asked_for(
    repository: &dyn CatalogRepository,
) {
    store(repository, three_rows()).await;
    for n in 0..5_u64 {
        repository
            .apply(
                RowChange::Insert(new_row(&format!("extra-{n}"))),
                record(ChangeAction::Added, &format!("extra-{n}"), 100 + n),
            )
            .await
            .unwrap();
    }

    let recent = repository.changes(0, 3).await.unwrap().0;

    assert_eq!(
        recent
            .iter()
            .map(|c| c.product_id.as_str())
            .collect::<Vec<_>>(),
        ["extra-4", "extra-3", "extra-2"]
    );
}

async fn changes_come_in_pages_with_the_total_and_no_change_is_on_two_of_them(
    repository: &dyn CatalogRepository,
) {
    for n in 0..7_u64 {
        repository
            .apply(
                RowChange::Insert(new_row(&format!("c{n}"))),
                record(ChangeAction::Added, &format!("c{n}"), 100 + n),
            )
            .await
            .unwrap();
    }
    let ids = |page: &[ProductChange]| {
        page.iter()
            .map(|c| c.product_id.clone())
            .collect::<Vec<_>>()
    };

    let (first, total) = repository.changes(0, 3).await.unwrap();
    let (second, _) = repository.changes(3, 3).await.unwrap();
    let (last, _) = repository.changes(6, 3).await.unwrap();
    let (beyond, beyond_total) = repository.changes(9, 3).await.unwrap();

    assert_eq!(total, 7);
    assert_eq!(ids(&first), ["c6", "c5", "c4"]);
    assert_eq!(ids(&second), ["c3", "c2", "c1"]);
    assert_eq!(ids(&last), ["c0"]);
    assert!(beyond.is_empty());
    assert_eq!(beyond_total, 7, "the total does not depend on the page");
}

async fn changes_before_a_time_are_forgotten_and_later_ones_kept(
    repository: &dyn CatalogRepository,
) {
    for (n, at) in [(0_u64, 100_u64), (1, 200), (2, 300)] {
        repository
            .apply(
                RowChange::Insert(new_row(&format!("c{n}"))),
                record(ChangeAction::Added, &format!("c{n}"), at),
            )
            .await
            .unwrap();
    }

    let forgotten = repository.forget_changes_before(250).await.unwrap();

    assert_eq!(forgotten, 2);
    let (left, total) = repository.changes(0, 10).await.unwrap();
    assert_eq!(total, 1);
    assert_eq!(left[0].product_id, "c2");
    // The entries themselves are not touched: only the record of who changed them.
    assert_eq!(repository.rows().await.unwrap().len(), 3);
    assert_eq!(repository.forget_changes_before(250).await.unwrap(), 0);
}

async fn a_recorded_change_comes_back_exactly_as_it_was_recorded(
    repository: &dyn CatalogRepository,
) {
    store(repository, three_rows()).await;
    let mut anonymous = record(ChangeAction::Added, "delta", 1_700_000_000);
    anonymous.editor_name = None;
    anonymous.fields = vec![];

    repository
        .apply(RowChange::Insert(new_row("delta")), anonymous.clone())
        .await
        .unwrap();
    repository
        .apply(
            RowChange::Delete {
                id: "delta".to_owned(),
            },
            record(ChangeAction::Removed, "delta", 1_700_000_001),
        )
        .await
        .unwrap();

    let recent = repository.changes(0, 10).await.unwrap().0;
    assert_eq!(recent[1], anonymous);
    assert_eq!(
        recent[0],
        record(ChangeAction::Removed, "delta", 1_700_000_001)
    );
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
    rows_come_back_in_the_order_they_were_inserted,
    an_entry_comes_back_exactly_as_it_was_stored,
    the_catalog_built_from_stored_rows_has_projects_first,
    loading_an_empty_repository_gives_an_empty_catalog_and_stores_nothing,
    loading_what_is_stored_serves_it,
    a_row_whose_id_differs_from_its_entrys_is_refused_and_not_recorded,
    a_row_whose_entry_has_no_text_id_is_refused_and_not_recorded,
    an_inserted_entry_goes_after_the_others_and_its_record_is_kept,
    a_replaced_entry_keeps_its_position_and_may_take_another_id,
    a_deleted_entry_is_gone_and_the_others_keep_their_positions,
    a_change_to_an_entry_that_is_not_stored_is_refused_and_not_recorded,
    an_id_that_is_stored_already_is_refused_and_neither_stored_nor_recorded,
    recent_changes_come_newest_first_and_no_more_than_asked_for,
    changes_come_in_pages_with_the_total_and_no_change_is_on_two_of_them,
    changes_before_a_time_are_forgotten_and_later_ones_kept,
    a_recorded_change_comes_back_exactly_as_it_was_recorded,
);

// --- Two writers at once --------------------------------------------------------------------

/// Two editors add the same id at the same moment: one wins, the other is told it is taken, and
/// only the winner's change and record are kept.
async fn two_inserts_of_one_id_at_once_store_exactly_one(repository: Arc<dyn CatalogRepository>) {
    let attempt = |repository: Arc<dyn CatalogRepository>| {
        tokio::spawn(async move {
            repository
                .apply(
                    RowChange::Insert(new_row("same")),
                    record(ChangeAction::Added, "same", 0),
                )
                .await
        })
    };
    let (a, b) = tokio::join!(
        attempt(Arc::clone(&repository)),
        attempt(Arc::clone(&repository))
    );
    let (a, b) = (a.unwrap(), b.unwrap());

    assert!(
        a.is_ok() != b.is_ok(),
        "exactly one of them wins: {a:?} / {b:?}"
    );
    assert!(matches!(
        a.err().or_else(|| b.err()),
        Some(RepositoryError::Conflict(_))
    ));
    assert_eq!(repository.rows().await.unwrap().len(), 1);
    assert_eq!(repository.changes(0, 10).await.unwrap().1, 1);
}

#[tokio::test]
async fn two_inserts_of_one_id_at_once_store_exactly_one_in_memory() {
    two_inserts_of_one_id_at_once_store_exactly_one(Arc::new(MemoryCatalogRepository::default()))
        .await;
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn two_inserts_of_one_id_at_once_store_exactly_one_in_postgres() {
    TestDatabase::run(|pool| async move {
        two_inserts_of_one_id_at_once_store_exactly_one(Arc::new(PgCatalogRepository::new(pool)))
            .await;
    })
    .await;
}

/// The positions of the two lists are numbered apart: a project and a product may both be first.
/// (Through the repository a position is given by the table, so this goes to the table itself.)
#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn a_project_and_a_product_may_share_a_position_in_postgres() {
    TestDatabase::run(|pool| async move {
        for (id, kind) in [("gamma", "project"), ("alpha", "product")] {
            let entry = json!({"id": id});
            sqlx::query("INSERT INTO catalog_entries (id, kind, position, entry) VALUES ($1, $2, 0, $3)")
                .bind(id)
                .bind(kind)
                .bind(&entry)
                .execute(&pool)
                .await
                .unwrap();
        }
        let twice = sqlx::query(
            "INSERT INTO catalog_entries (id, kind, position, entry) VALUES ('beta', 'product', 0, $1)",
        )
        .bind(json!({"id": "beta"}))
        .execute(&pool)
        .await;
        assert!(twice.is_err(), "within one kind a position is used once");
    })
    .await;
}
