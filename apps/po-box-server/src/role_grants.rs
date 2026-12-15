//! Who holds which role: the small table behind "may this person edit the products".
//!
//! A grant is one row, one Atlassian account and one role name. This module does not know which
//! roles exist: a role name is policy that belongs next to what it protects (`product_admin` names
//! `product-editor`), and the session check puts a person's roles into `Principal.roles`, which
//! the code that protects something reads with `has_role`. Nothing here, and nothing in
//! `Principal`, is specific to one role.
//!
//! Roles are read on every request, not once at sign-in, so taking a role away (a row deleted in
//! the database) applies at the next click and not when the 12-hour session ends. There is no
//! screen or API to grant a role: someone with access to the database inserts a row. The first
//! editors are bootstrapped from `INITIAL_PRODUCT_EDITORS`, once, when nobody holds the role.
//!
//! Like the catalog, it sits behind a small trait with a Postgres implementation and an in-memory
//! one, held to the same behaviour by `tests/role_grants.rs`.

use std::{
    collections::HashSet,
    sync::{Mutex, PoisonError},
};

use sqlx::PgPool;

use crate::catalog_repository::{RepositoryError, RepositoryFuture};

pub trait RoleGrants: Send + Sync + std::fmt::Debug {
    /// The roles `account_id` holds.
    fn roles_of(&self, account_id: &str) -> RepositoryFuture<'_, HashSet<String>>;

    /// Gives `role` to every one of `accounts` when nobody holds it yet, and answers how many it
    /// gave it to (none when somebody already holds it, whoever they are). Two servers starting
    /// together both ask, and one of them grants.
    fn grant_if_unheld<'a>(
        &'a self,
        role: &'a str,
        accounts: &'a [String],
    ) -> RepositoryFuture<'a, usize>;
}

fn unavailable(error: sqlx::Error) -> RepositoryError {
    RepositoryError::Unavailable(Box::new(error))
}

#[derive(Debug, Clone)]
pub struct PgRoleGrants {
    pool: PgPool,
}

impl PgRoleGrants {
    #[must_use]
    pub const fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

impl RoleGrants for PgRoleGrants {
    fn roles_of(&self, account_id: &str) -> RepositoryFuture<'_, HashSet<String>> {
        let account_id = account_id.to_owned();
        Box::pin(async move {
            let roles: Vec<String> =
                sqlx::query_scalar("SELECT role FROM role_grants WHERE account_id = $1")
                    .bind(&account_id)
                    .fetch_all(&self.pool)
                    .await
                    .map_err(unavailable)?;
            Ok(roles.into_iter().collect())
        })
    }

    fn grant_if_unheld<'a>(
        &'a self,
        role: &'a str,
        accounts: &'a [String],
    ) -> RepositoryFuture<'a, usize> {
        Box::pin(async move {
            let mut transaction = self.pool.begin().await.map_err(unavailable)?;
            sqlx::query("LOCK TABLE role_grants IN EXCLUSIVE MODE")
                .execute(&mut *transaction)
                .await
                .map_err(unavailable)?;
            let holders: i64 =
                sqlx::query_scalar("SELECT count(*) FROM role_grants WHERE role = $1")
                    .bind(role)
                    .fetch_one(&mut *transaction)
                    .await
                    .map_err(unavailable)?;
            if holders > 0 {
                return Ok(0);
            }
            let mut granted = 0;
            for account in accounts {
                let done = sqlx::query(
                    "INSERT INTO role_grants (account_id, role) VALUES ($1, $2) \
                     ON CONFLICT DO NOTHING",
                )
                .bind(account)
                .bind(role)
                .execute(&mut *transaction)
                .await
                .map_err(unavailable)?;
                granted += usize::try_from(done.rows_affected()).unwrap_or_default();
            }
            transaction.commit().await.map_err(unavailable)?;
            Ok(granted)
        })
    }
}

/// The grants kept in memory, for tests. Nothing survives it.
#[derive(Debug, Default)]
pub struct MemoryRoleGrants {
    grants: Mutex<HashSet<(String, String)>>,
}

impl MemoryRoleGrants {
    /// Gives `role` to `account_id`, as an `INSERT` by whoever runs the database would.
    pub fn grant(&self, account_id: &str, role: &str) {
        self.grants
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert((account_id.to_owned(), role.to_owned()));
    }

    /// Takes `role` away from `account_id`, as a `DELETE` would.
    pub fn revoke(&self, account_id: &str, role: &str) {
        self.grants
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&(account_id.to_owned(), role.to_owned()));
    }
}

impl RoleGrants for MemoryRoleGrants {
    fn roles_of(&self, account_id: &str) -> RepositoryFuture<'_, HashSet<String>> {
        let account_id = account_id.to_owned();
        Box::pin(async move {
            Ok(self
                .grants
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .iter()
                .filter(|(account, _)| *account == account_id)
                .map(|(_, role)| role.clone())
                .collect())
        })
    }

    fn grant_if_unheld<'a>(
        &'a self,
        role: &'a str,
        accounts: &'a [String],
    ) -> RepositoryFuture<'a, usize> {
        Box::pin(async move {
            let mut grants = self.grants.lock().unwrap_or_else(PoisonError::into_inner);
            if grants.iter().any(|(_, held)| held == role) {
                return Ok(0);
            }
            let before = grants.len();
            grants.extend(
                accounts
                    .iter()
                    .map(|account| (account.clone(), role.to_owned())),
            );
            Ok(grants.len() - before)
        })
    }
}
