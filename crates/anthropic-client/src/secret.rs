//! The type credentials travel in.

use std::fmt;

/// A credential. It never prints: `Debug` hides it, so it cannot reach a log by accident.
///
/// (`atlassian-oauth` has the same type for the same reason. The two crates are deliberately
/// independent of each other, and neither is the right home for a type both would share.)
#[derive(Clone)]
pub struct Secret(String);

impl Secret {
    #[must_use]
    pub const fn new(value: String) -> Self {
        Self(value)
    }

    /// The credential itself, for the one place that sends it.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret([redacted])")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_never_prints() {
        let secret = Secret::new("sk-very-secret".to_owned());
        assert!(!format!("{secret:?}").contains("sk-very-secret"));
        assert_eq!(secret.expose(), "sk-very-secret");
    }
}
