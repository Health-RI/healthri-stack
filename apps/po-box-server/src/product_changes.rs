//! Who changed which product or project, and when: what one recorded change holds.
//!
//! A change is recorded in the same transaction that makes it (`catalog_repository`, the
//! `catalog_changes` table), so a change and its record are never one without the other. It holds
//! the account id and name of the editor, what was done, the id and name of the product or
//! project, and the *names* of the inputs that changed. Never what they were changed to or from:
//! a description can be long and is only ever read by the assistant, and the point is to answer
//! "who touched this", not to keep a second copy of the content. The server never trims the
//! record (one short row per change) except by retention (see `retention`). It is listed a page at a
//! time, newest first, with the total, like every list that can grow.

use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{product_entry::ProductEntry, product_store::Saved};

/// How many changes a page holds when the request does not say.
pub const DEFAULT_CHANGES_PAGE_SIZE: u32 = 20;
/// The most changes a page may hold.
pub const MAX_CHANGES_PAGE_SIZE: u32 = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ChangeAction {
    Added,
    Changed,
    Removed,
}

/// How the `catalog_changes` table spells each action. Its `CHECK` allows exactly these.
const ACTION_ADDED: &str = "added";
const ACTION_CHANGED: &str = "changed";
const ACTION_REMOVED: &str = "removed";

impl ChangeAction {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Added => ACTION_ADDED,
            Self::Changed => ACTION_CHANGED,
            Self::Removed => ACTION_REMOVED,
        }
    }

    /// The action `name` spells, as [`ChangeAction::as_str`] writes it.
    #[must_use]
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            ACTION_ADDED => Some(Self::Added),
            ACTION_CHANGED => Some(Self::Changed),
            ACTION_REMOVED => Some(Self::Removed),
            _ => None,
        }
    }
}

/// One saved change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ProductChange {
    /// When it was saved, in seconds since 1 January 1970 (UTC).
    pub at: u64,
    /// The Atlassian account id of the editor.
    pub editor: String,
    /// The editor's name in Atlassian, when it was known.
    pub editor_name: Option<String>,
    pub action: ChangeAction,
    /// The id of the product or project, as it was after the change (before it, for a removal).
    pub product_id: String,
    pub product_name: String,
    /// The inputs that changed, by name (`name`, `jira_projects`, ...). Empty for an addition or
    /// a removal, which change the entry as a whole.
    pub fields: Vec<String>,
}

/// One page of the record of changes, newest first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct ChangesPage {
    pub items: Vec<ProductChange>,
    /// How many changes are recorded across all pages.
    pub total: usize,
    /// The page these are, counting from 1.
    pub page: u32,
    pub page_size: u32,
}

/// The names of the inputs on which `before` and `after` differ, in the order of the form.
#[must_use]
pub fn changed_fields(before: &ProductEntry, after: &ProductEntry) -> Vec<String> {
    let differing = [
        ("id", before.id != after.id),
        ("name", before.name != after.name),
        ("summary", before.summary != after.summary),
        ("description", before.description != after.description),
        ("kind", before.kind != after.kind),
        ("jira_projects", before.jira_projects != after.jira_projects),
        ("repositories", before.repositories != after.repositories),
    ];
    differing
        .into_iter()
        .filter(|&(_, differs)| differs)
        .map(|(name, _)| name.to_owned())
        .collect()
}

impl ProductChange {
    /// What `saved` did, done by `editor` at `at`.
    #[must_use]
    pub fn of(saved: &Saved, editor: &str, editor_name: Option<&str>, at: u64) -> Self {
        let (action, shown, fields) = match saved {
            Saved::Added(after) => (ChangeAction::Added, after, Vec::new()),
            Saved::Removed(before) => (ChangeAction::Removed, before, Vec::new()),
            Saved::Changed { before, after } => (
                ChangeAction::Changed,
                after,
                changed_fields(&ProductEntry::from(before), &ProductEntry::from(after)),
            ),
        };
        Self {
            at,
            editor: editor.to_owned(),
            editor_name: editor_name.map(str::to_owned),
            action,
            product_id: shown.id.clone(),
            product_name: shown.name.clone(),
            fields,
        }
    }
}

/// Seconds since the Unix epoch now. A clock set before 1970 reads as 0.
#[must_use]
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

#[cfg(test)]
// A failed `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::products::ProductCatalog;

    const FILE: &str = r#"{"products": [{
        "id": "tool", "name": "Tool", "summary": "A tool.", "description": "SECRET-TEXT",
        "jira_projects": [{"project_key": "IMG"}]
    }]}"#;

    fn tool() -> crate::products::Product {
        ProductCatalog::from_json(FILE)
            .unwrap()
            .get("tool")
            .unwrap()
            .clone()
    }

    #[test]
    fn an_edit_names_the_inputs_that_changed_and_never_the_text_in_them() {
        let before = tool();
        let mut after = before.clone();
        after.name = "Tool, renamed".to_owned();
        after.description = "SECRET-NEW-TEXT".to_owned();
        let saved = Saved::Changed { before, after };

        let change = ProductChange::of(&saved, "acc-1", Some("Ed"), 7);

        assert_eq!(change.action, ChangeAction::Changed);
        assert_eq!(change.fields, ["name", "description"]);
        let line = serde_json::to_string(&change).unwrap();
        assert!(!line.contains("SECRET"), "{line}");
    }

    #[test]
    fn an_addition_and_a_removal_name_the_entry_and_no_inputs() {
        let added = Saved::Added(tool());
        let removed = Saved::Removed(tool());

        let added = ProductChange::of(&added, "acc-1", None, 1);
        let removed = ProductChange::of(&removed, "acc-1", None, 2);

        assert_eq!(
            (added.action, added.product_id.as_str()),
            (ChangeAction::Added, "tool")
        );
        assert_eq!(removed.action, ChangeAction::Removed);
        assert!(added.fields.is_empty() && removed.fields.is_empty());
    }

    #[test]
    fn every_action_is_read_back_from_the_name_it_is_written_as() {
        for action in [
            ChangeAction::Added,
            ChangeAction::Changed,
            ChangeAction::Removed,
        ] {
            assert_eq!(ChangeAction::from_name(action.as_str()), Some(action));
        }
        assert_eq!(ChangeAction::from_name("renamed"), None);
    }
}
