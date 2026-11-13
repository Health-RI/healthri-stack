//! Who may change the schemas.
//!
//! Reading schemas is open to anyone signed in; creating one, editing or discarding a draft and
//! releasing a version need the `schema-curator` role (or `admin`). Releasing is the same
//! permission as editing: a release changes no record, since each is linked to the version it
//! conforms to, so the extra gate would add roles without adding safety.
//!
//! A free function over [`Principal`], defined next to what it protects rather than as a method on
//! the identity type: which role may do what is policy for schemas, not part of an identity (see
//! `auth-core`). The role names are this module's own, like the ones in `resources.rs`.

use auth_core::{AuthzError, Principal};

/// The realm role that may create and release schemas.
const ROLE_SCHEMA_CURATOR: &str = "schema-curator";

/// The realm role that may do everything.
const ROLE_ADMIN: &str = "admin";

/// Allows the principal to change schemas.
///
/// # Errors
///
/// Returns [`AuthzError::Forbidden`] for anyone who is neither a schema curator nor an admin.
pub fn require_curator(principal: &Principal) -> Result<(), AuthzError> {
    if principal.has_role(ROLE_SCHEMA_CURATOR) || principal.has_role(ROLE_ADMIN) {
        Ok(())
    } else {
        Err(AuthzError::Forbidden)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    fn principal(roles: &[&str]) -> Principal {
        Principal {
            subject: "subject".to_owned(),
            display_name: None,
            email: None,
            roles: roles
                .iter()
                .map(|role| (*role).to_owned())
                .collect::<HashSet<_>>(),
        }
    }

    #[test]
    fn a_curator_may_change_schemas() {
        assert!(require_curator(&principal(&["schema-curator"])).is_ok());
    }

    #[test]
    fn an_admin_may_too() {
        assert!(require_curator(&principal(&["admin"])).is_ok());
    }

    #[test]
    fn anyone_else_may_not() {
        assert!(require_curator(&principal(&[])).is_err());
        assert!(require_curator(&principal(&["something-else"])).is_err());
    }
}
