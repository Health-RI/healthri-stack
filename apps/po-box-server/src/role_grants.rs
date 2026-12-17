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
//! editors are bootstrapped from `INITIAL_PRODUCT_EDITORS`, once (`role_bootstraps` records it), when
//! nobody holds the role.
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

    /// Gives `role` to every one of `accounts` the first time it is asked, when nobody holds the
    /// role, and answers how many it gave it to. Only once: a start that finds the role held
    /// (whoever holds it) or gives it counts as the bootstrap being over, and no later start gives
    /// the role to these accounts again, however many holders are removed meanwhile. A start that
    /// names nobody and finds nobody holding the role leaves the bootstrap open. Two servers
    /// starting together both ask, and one of them grants.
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
            let bootstrapped: bool =
                sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM role_bootstraps WHERE role = $1)")
                    .bind(role)
                    .fetch_one(&mut *transaction)
                    .await
                    .map_err(unavailable)?;
            if bootstrapped || (holders == 0 && accounts.is_empty()) {
                return Ok(0);
            }
            let mut granted = 0;
            for account in accounts.iter().filter(|_| holders == 0) {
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
            sqlx::query("INSERT INTO role_bootstraps (role) VALUES ($1) ON CONFLICT DO NOTHING")
                .bind(role)
                .execute(&mut *transaction)
                .await
                .map_err(unavailable)?;
            transaction.commit().await.map_err(unavailable)?;
            Ok(granted)
        })
    }
}

/// The grants kept in memory, for tests. Nothing survives it.
#[derive(Debug, Default)]
pub struct MemoryRoleGrants {
    grants: Mutex<HashSet<(String, String)>>,
    bootstrapped: Mutex<HashSet<String>>,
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
            let held = grants.iter().any(|(_, held)| held == role);
            // The bootstrap is over once a start has found the role held or has given it, and a
            // start that names nobody and finds it unheld leaves it open.
            let first_time = {
                let mut done = self
                    .bootstrapped
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner);
                (held || !accounts.is_empty()) && done.insert(role.to_owned())
            };
            if !first_time || held {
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
