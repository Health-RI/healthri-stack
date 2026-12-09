//! What a caller who is not signed in may see of what this Metadata Point publishes.
//!
//! Published records and released schemas are open to anyone (see [`crate::open_router`]); the
//! people behind them are not. Who owns a record, who created a schema and who released a version
//! are Keycloak usernames: personal data, shown only to someone signed in to this Metadata Point, never to an
//! anonymous caller. Kept in one place so every open route answers that question the same way.

use auth_core::Principal;

/// Whether `viewer` may see who owns, created or released something.
#[must_use]
pub const fn may_see_people(viewer: Option<&Principal>) -> bool {
    viewer.is_some()
}

/// `name` if `viewer` may see it, otherwise `None`.
#[must_use]
pub fn person_for(viewer: Option<&Principal>, name: Option<&String>) -> Option<String> {
    if may_see_people(viewer) {
        name.cloned()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn someone() -> Principal {
        Principal {
            subject: "s".to_owned(),
            email: None,
            display_name: None,
            roles: HashSet::new(),
        }
    }

    #[test]
    fn a_signed_in_viewer_sees_who_it_was() {
        let name = "testuser".to_owned();
        assert_eq!(person_for(Some(&someone()), Some(&name)), Some(name));
    }

    #[test]
    fn an_anonymous_viewer_does_not() {
        assert_eq!(person_for(None, Some(&"testuser".to_owned())), None);
        assert!(!may_see_people(None));
    }
}
