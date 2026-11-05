//! The conversation on a request between its requester and the provider it is assigned to.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::validation::{FieldError, LONG_TEXT_MAX_CHARS, Problems};

/// One message on a request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct Comment {
    pub id: Uuid,
    /// Who wrote it, by the name they signed in with.
    pub author: Option<String>,
    pub text: String,
    /// When Dataverse stored it, as an RFC 3339 timestamp.
    pub created_on: Option<String>,
}

/// `POST /api/requests/{id}/comments`'s body.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NewComment {
    pub text: String,
}

impl NewComment {
    #[must_use]
    pub fn check(&self) -> Vec<FieldError> {
        let mut problems = Problems::new("comment");
        problems.required_text("text", Some(&self.text));
        problems.max_chars("text", Some(&self.text), LONG_TEXT_MAX_CHARS);
        problems.into_vec()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_comment_needs_some_text_and_not_too_much() {
        assert!(
            NewComment {
                text: "Hello".into()
            }
            .check()
            .is_empty()
        );
        assert_eq!(
            NewComment { text: "  ".into() }.check()[0].field,
            "comment.text"
        );
        let long = NewComment {
            text: "a".repeat(LONG_TEXT_MAX_CHARS + 1),
        };
        assert_eq!(long.check().len(), 1);
    }
}
