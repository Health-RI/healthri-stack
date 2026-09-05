//! An identity-provider-agnostic identity contract every service depends on instead of any
//! specific identity provider's token shape.
//!
//! [`Principal`] is deliberately thin: who the caller is, and what roles they hold. It carries no
//! resource-specific authorization policy (e.g. "can this principal edit this dataset") — that's
//! business logic that belongs next to the resource it protects, not bolted onto the identity
//! type, so this crate never has to grow a method per resource kind as more get added.
//!
//! An `IdP` integration (e.g. `keycloak-auth`) is an adapter: it validates a token however that
//! provider requires, then produces a [`Principal`] and inserts it into the request extensions.
//! Handlers extract it via the [`FromRequestParts`] impl below, which knows nothing about how it
//! got there — swapping the `IdP` means swapping the adapter, never the handler code.

use std::collections::HashSet;

use axum::extract::FromRequestParts;
use axum::http::StatusCode;
use axum::http::request::Parts;

/// The authenticated caller, independent of which identity provider validated them.
#[derive(Debug, Clone)]
pub struct Principal {
    /// Stable identifier from the `IdP` (e.g. a JWT's `sub` claim). Suitable for use as an
    /// ownership key, but note it's only stable for as long as the *same* `IdP` issues it — see
    /// the caveat on `resources.owner_subject` in `fair-data-point-server`'s migrations.
    pub subject: String,
    pub email: Option<String>,
    pub display_name: Option<String>,
    pub roles: HashSet<String>,
}

impl Principal {
    #[must_use]
    pub fn has_role(&self, role: &str) -> bool {
        self.roles.contains(role)
    }

    #[must_use]
    pub fn is_admin(&self) -> bool {
        self.has_role("admin")
    }
}

/// A generic "this principal isn't allowed to do that" outcome.
///
/// Resource-specific policy functions (e.g. `fair-data-point-server`'s
/// `resources::authorize_edit`) return this rather than each resource kind defining its own
/// forbidden-error type.
#[derive(Debug, thiserror::Error)]
pub enum AuthzError {
    #[error("insufficient permissions")]
    Forbidden,
}

/// Extracts the [`Principal`] an auth adapter's middleware inserted into the request extensions.
/// Only usable on routes behind such a middleware; generic over any adapter, not just Keycloak's.
impl<S> FromRequestParts<S> for Principal
where
    S: Send + Sync,
{
    type Rejection = (StatusCode, &'static str);

    // Kept as `async fn` to match the shape of the `FromRequestParts` trait rather than manually
    // returning `impl Future`, even though this impl never awaits.
    #[allow(clippy::unused_async_trait_impl)]
    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<Self>()
            .cloned()
            .ok_or((StatusCode::UNAUTHORIZED, "missing authenticated principal"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn principal(subject: &str, roles: &[&str]) -> Principal {
        Principal {
            subject: subject.to_owned(),
            email: None,
            display_name: None,
            roles: roles.iter().map(|role| (*role).to_owned()).collect(),
        }
    }

    #[test]
    fn has_role_checks_membership() {
        let alice = principal("alice", &["curator"]);
        assert!(alice.has_role("curator"));
        assert!(!alice.has_role("admin"));
    }

    #[test]
    fn is_admin_checks_the_admin_role_specifically() {
        assert!(principal("alice", &["admin"]).is_admin());
        assert!(!principal("alice", &["curator"]).is_admin());
        assert!(!principal("alice", &[]).is_admin());
    }
}
