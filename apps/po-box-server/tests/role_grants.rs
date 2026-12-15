//! What every [`RoleGrants`] must do, run against both implementations: the in-memory one the
//! server's other tests use, and the Postgres one the server runs on.
//!
//! The Postgres half needs a Postgres it may create databases on; see `test_database`. Run it with
//! `DATABASE_URL=… cargo test -p po-box-server --test role_grants -- --ignored`
//! (`pnpm nx run po-box-server:test-postgres`).

// A failed expectation is how a test fails.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod test_database;

use std::{collections::HashSet, sync::Arc};

use po_box_server::role_grants::{MemoryRoleGrants, PgRoleGrants, RoleGrants};
use test_database::TestDatabase;

const EDITOR: &str = "product-editor";
const OTHER_ROLE: &str = "schema-curator";

fn accounts(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

fn set(names: &[&str]) -> HashSet<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

async fn a_person_nobody_gave_a_role_holds_none(grants: &dyn RoleGrants) {
    assert!(grants.roles_of("acc-1").await.unwrap().is_empty());
}

async fn granting_when_nobody_holds_the_role_gives_it_to_every_account_named(
    grants: &dyn RoleGrants,
) {
    let granted = grants
        .grant_if_unheld(EDITOR, &accounts(&["acc-1", "acc-2"]))
        .await
        .unwrap();

    assert_eq!(granted, 2);
    assert_eq!(grants.roles_of("acc-1").await.unwrap(), set(&[EDITOR]));
    assert_eq!(grants.roles_of("acc-2").await.unwrap(), set(&[EDITOR]));
    // Not anyone else.
    assert!(grants.roles_of("acc-3").await.unwrap().is_empty());
}

async fn granting_again_changes_nothing_once_somebody_holds_the_role(grants: &dyn RoleGrants) {
    grants
        .grant_if_unheld(EDITOR, &accounts(&["acc-1"]))
        .await
        .unwrap();

    let granted = grants
        .grant_if_unheld(EDITOR, &accounts(&["acc-2", "acc-3"]))
        .await
        .unwrap();

    assert_eq!(granted, 0);
    assert!(grants.roles_of("acc-2").await.unwrap().is_empty());
    assert_eq!(grants.roles_of("acc-1").await.unwrap(), set(&[EDITOR]));
}

async fn a_role_held_by_somebody_does_not_stop_another_role_being_granted(grants: &dyn RoleGrants) {
    grants
        .grant_if_unheld(EDITOR, &accounts(&["acc-1"]))
        .await
        .unwrap();

    let granted = grants
        .grant_if_unheld(OTHER_ROLE, &accounts(&["acc-1", "acc-2"]))
        .await
        .unwrap();

    assert_eq!(granted, 2);
    assert_eq!(
        grants.roles_of("acc-1").await.unwrap(),
        set(&[EDITOR, OTHER_ROLE])
    );
}

async fn naming_nobody_grants_nothing_and_leaves_the_role_unheld(grants: &dyn RoleGrants) {
    assert_eq!(grants.grant_if_unheld(EDITOR, &[]).await.unwrap(), 0);

    // Still unheld, so a later start with editors named still grants it.
    let granted = grants
        .grant_if_unheld(EDITOR, &accounts(&["acc-1"]))
        .await
        .unwrap();
    assert_eq!(granted, 1);
}

async fn an_account_named_twice_is_granted_once(grants: &dyn RoleGrants) {
    let granted = grants
        .grant_if_unheld(EDITOR, &accounts(&["acc-1", "acc-1"]))
        .await
        .unwrap();

    assert_eq!(granted, 1);
}

async fn two_starts_at_once_grant_the_role_exactly_once(grants: Arc<dyn RoleGrants>) {
    let first = Arc::clone(&grants);
    let second = Arc::clone(&grants);
    let (a, b) = tokio::join!(
        tokio::spawn(async move {
            first
                .grant_if_unheld(EDITOR, &accounts(&["acc-1"]))
                .await
                .unwrap()
        }),
        tokio::spawn(async move {
            second
                .grant_if_unheld(EDITOR, &accounts(&["acc-2"]))
                .await
                .unwrap()
        }),
    );

    // One of them granted, the other found the role held; exactly one account holds it.
    assert_eq!(a.unwrap() + b.unwrap(), 1);
    let holders = grants.roles_of("acc-1").await.unwrap().len()
        + grants.roles_of("acc-2").await.unwrap().len();
    assert_eq!(holders, 1);
}

macro_rules! contract {
    ($($check:ident),+ $(,)?) => {
        mod memory {
            use super::*;
            $(
                #[tokio::test]
                async fn $check() {
                    super::$check(&MemoryRoleGrants::default()).await;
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
                        super::$check(&PgRoleGrants::new(pool)).await;
                    })
                    .await;
                }
            )+
        }
    };
}

contract!(
    a_person_nobody_gave_a_role_holds_none,
    granting_when_nobody_holds_the_role_gives_it_to_every_account_named,
    granting_again_changes_nothing_once_somebody_holds_the_role,
    a_role_held_by_somebody_does_not_stop_another_role_being_granted,
    naming_nobody_grants_nothing_and_leaves_the_role_unheld,
    an_account_named_twice_is_granted_once,
);

#[tokio::test]
async fn two_starts_at_once_grant_the_role_exactly_once_in_memory() {
    two_starts_at_once_grant_the_role_exactly_once(Arc::new(MemoryRoleGrants::default())).await;
}

#[tokio::test]
#[ignore = "needs Postgres: set DATABASE_URL"]
async fn two_starts_at_once_grant_the_role_exactly_once_in_postgres() {
    TestDatabase::run(|pool| async move {
        two_starts_at_once_grant_the_role_exactly_once(Arc::new(PgRoleGrants::new(pool))).await;
    })
    .await;
}
