//! Who may use PO Box. Authorization is generic RBAC: the identity type carries only role names,
//! and the role this service gates on is named here, next to what it protects.

use auth_core::Principal;

use crate::error::AppError;

/// The realm role a person needs to draft and create tickets.
pub const ROLE_PRODUCT_OWNER: &str = "product-owner";

/// # Errors
///
/// [`AppError::MissingRole`] (a 403) when the caller is signed in but is not a Product Owner.
pub fn require_product_owner(principal: &Principal) -> Result<(), AppError> {
    if principal.has_role(ROLE_PRODUCT_OWNER) {
        Ok(())
    } else {
        Err(AppError::MissingRole(ROLE_PRODUCT_OWNER))
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    fn principal(roles: &[&str]) -> Principal {
        Principal {
            subject: "subject".to_owned(),
            email: None,
            display_name: None,
            roles: roles
                .iter()
                .map(|r| (*r).to_owned())
                .collect::<HashSet<_>>(),
        }
    }

    #[test]
    fn a_product_owner_is_let_through() {
        assert!(require_product_owner(&principal(&[ROLE_PRODUCT_OWNER])).is_ok());
    }

    #[test]
    fn anyone_else_is_refused_even_with_other_roles() {
        assert!(require_product_owner(&principal(&[])).is_err());
        assert!(require_product_owner(&principal(&["admin", "schema-curator"])).is_err());
    }
}
