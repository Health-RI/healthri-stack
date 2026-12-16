//! A ticket draft: what the assistant writes, the person reviews, and Jira finally receives.
//!
//! A draft is a title plus one value per field of its type's template. Whatever the assistant
//! returns is normalised against that template ([`Draft::normalized`]) so the client and Jira
//! only ever see the fields the template defines, in its order, shaped as its kind says.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    difficulty::DifficultyMatrix,
    products::Product,
    templates::{AFFECTED_REPOSITORIES, FieldKind, TicketType, template_for},
};

/// The marker the assistant writes where it does not know something. A draft that still holds
/// one cannot be created: guessing is how a ticket ends up wrong.
pub const UNKNOWN_MARKER: &str = "TBC";

/// Jira's own limit on an issue summary.
pub const MAX_TITLE_CHARS: usize = 255;

/// One field's value. `text` holds the value of a text or line field, `items` that of a list or
/// numbered-steps field; the other stays empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DraftField {
    pub key: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub items: Vec<String>,
}

impl DraftField {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.text.trim().is_empty() && self.items.iter().all(|item| item.trim().is_empty())
    }

    fn mentions_unknown(&self) -> bool {
        self.text.contains(UNKNOWN_MARKER)
            || self.items.iter().any(|item| item.contains(UNKNOWN_MARKER))
    }
}

/// The story points of a story, and whether the assistant or the person chose them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct StoryPoints {
    /// One of the difficulty matrix's values.
    pub value: u32,
    /// Why the assistant suggested this value: the moving parts it counted. Absent when the person
    /// chose the value: the reason justified the value the assistant picked, not another one, and
    /// the assistant never changes points the person chose.
    #[serde(default)]
    pub reason: Option<String>,
}

impl StoryPoints {
    /// The points with a reason that is only white space taken for no reason.
    fn normalized(self) -> Self {
        let reason = self
            .reason
            .map(|reason| reason.trim().to_owned())
            .filter(|reason| !reason.is_empty());
        Self { reason, ..self }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct Draft {
    pub id: String,
    pub ticket_type: TicketType,
    pub title: String,
    /// Whether the person flagged the draft as still to be refined: the Jira issue then gets the
    /// `ToBeRefined` label. Only the person sets it; the assistant's answers never change it.
    /// It defaults to unchecked so a draft stored in the browser before this field existed still
    /// loads.
    #[serde(default)]
    pub to_be_refined: bool,
    /// The story points, for a story only: a task, bug or spike never has any. Absent until the
    /// assistant suggests some or the person picks a value, and then written to Jira when the
    /// ticket is created.
    #[serde(default)]
    pub story_points: Option<StoryPoints>,
    pub fields: Vec<DraftField>,
}

impl Draft {
    /// The same draft with exactly its template's fields, in the template's order, trimmed, with
    /// each field holding the value its kind calls for.
    #[must_use]
    pub fn normalized(self) -> Self {
        let template = template_for(self.ticket_type);
        let fields = template
            .fields
            .iter()
            .map(|spec| {
                let given = self.fields.iter().find(|field| field.key == spec.key);
                let (text, items) = given.map_or_else(Default::default, |field| {
                    (field.text.trim().to_owned(), field.items.clone())
                });
                match spec.kind {
                    FieldKind::Text | FieldKind::Line => DraftField {
                        key: spec.key.to_owned(),
                        text,
                        items: Vec::new(),
                    },
                    FieldKind::List | FieldKind::Steps => DraftField {
                        key: spec.key.to_owned(),
                        text: String::new(),
                        items: items
                            .into_iter()
                            .map(|item| item.trim().to_owned())
                            .filter(|item| !item.is_empty())
                            .collect(),
                    },
                }
            })
            .collect();
        // Only a story has points: whatever else carries some (a story turned into a task, a
        // client that sends them anyway) loses them here, so none can reach Jira.
        let story_points = match self.ticket_type {
            TicketType::Story => self.story_points.map(StoryPoints::normalized),
            TicketType::Spike | TicketType::Task | TicketType::Bug => None,
        };
        Self {
            title: self.title.trim().to_owned(),
            fields,
            story_points,
            ..self
        }
    }

    /// What is wrong with the draft's story points against `matrix`, in words a person can act on.
    /// Empty when it has none or they are one of the matrix's values. The matrix is configuration,
    /// so a value the browser kept from before it changed can stop being one. Expects a
    /// [normalised](Self::normalized) draft.
    #[must_use]
    pub fn points_problems(&self, matrix: &DifficultyMatrix) -> Vec<String> {
        match &self.story_points {
            Some(points) if !matrix.contains(points.value) => vec![format!(
                "{} story points is not a value of the difficulty matrix: choose another",
                points.value
            )],
            _ => Vec::new(),
        }
    }

    /// Whether every field is empty: a title with nothing written under it.
    #[must_use]
    pub fn has_no_field_content(&self) -> bool {
        self.fields.iter().all(DraftField::is_empty)
    }

    /// This draft, as the assistant returned it to update `previous`, with `previous`'s content
    /// put back into every field it left empty. Both must be [normalised](Self::normalized).
    ///
    /// The assistant may add or change content but never erase it: an answer that returns only
    /// the field that changed (or empty entries for the rest, which a strict schema invites) must
    /// not wipe the others. Erasing is the person's, by hand. When the type changed the two
    /// templates differ, so the answer stands as it is.
    #[must_use]
    pub fn keeping_content_of(mut self, previous: &Self) -> Self {
        if self.ticket_type != previous.ticket_type {
            return self;
        }
        for field in &mut self.fields {
            if field.is_empty()
                && let Some(kept) = previous.fields.iter().find(|old| old.key == field.key)
            {
                field.clone_from(kept);
            }
        }
        self
    }

    /// Every piece of text the draft holds: the title, then each field's text and list items.
    /// Each is returned separately so a check over them never reads across two fields.
    pub fn texts(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.title.as_str()).chain(self.fields.iter().flat_map(|field| {
            std::iter::once(field.text.as_str()).chain(field.items.iter().map(String::as_str))
        }))
    }

    /// What stops this draft from being created in `product`'s Jira project, in words a person
    /// can act on. Empty when it is ready. Expects a [normalised](Self::normalized) draft.
    #[must_use]
    pub fn problems(&self, product: &Product) -> Vec<String> {
        let template = template_for(self.ticket_type);
        let mut problems = Vec::new();
        if product
            .jira
            .issue_types
            .for_type(self.ticket_type)
            .is_none()
        {
            problems.push(format!(
                "{} has no {} issue type in Jira, so this ticket cannot be created there",
                product.name,
                template.label.to_lowercase()
            ));
        }
        if self.title.is_empty() {
            problems.push("The ticket needs a title".to_owned());
        } else if self.title.chars().count() > MAX_TITLE_CHARS {
            problems.push(format!(
                "The title is longer than {MAX_TITLE_CHARS} characters"
            ));
        }
        for spec in template.fields {
            let Some(field) = self.fields.iter().find(|field| field.key == spec.key) else {
                continue;
            };
            if field.is_empty() && !spec.optional {
                problems.push(format!("{} is empty", spec.label));
            } else if field.mentions_unknown() {
                problems.push(format!(
                    "{} still has a {UNKNOWN_MARKER}: fill in what is missing",
                    spec.label
                ));
            } else if spec.key == AFFECTED_REPOSITORIES {
                problems.extend(foreign_repositories(field, product));
            }
        }
        problems
    }
}

/// A problem for each Affected Repositories item that is not one of the product's repositories.
///
/// The repositories are the product's own, from the configuration, because that is what the ticket
/// is for: a name that is not one of them is a typo, another product's repository, or something the
/// assistant made up, and a person reading the ticket in Jira would be sent after it. A product
/// with no repository configured has nothing to check against, and names are not checked then.
fn foreign_repositories(field: &DraftField, product: &Product) -> Vec<String> {
    if product.repositories.is_empty() {
        return Vec::new();
    }
    let allowed = product
        .repositories
        .iter()
        .map(|repo| repo.source.repo.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    field
        .items
        .iter()
        .filter(|item| !product.has_repository(item))
        .map(|item| {
            format!(
                "Affected Repositories lists {item:?}, which is not one of {}'s repositories ({allowed})",
                product.name
            )
        })
        .collect()
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use crate::products::ProductCatalog;

    const PRODUCTS: &str = r#"{"products": [
        {"id": "a", "name": "A", "summary": "s", "description": "d",
         "jira": {"project_key": "IMPL", "board_id": 1,
                  "issue_types": {"spike": "Spike", "task": "Task", "story": "Story", "bug": "Bug"}}},
        {"id": "b", "name": "B", "summary": "s", "description": "d",
         "jira": {"project_key": "FDP", "board_id": 2, "issue_types": {"task": "Task"}}}
    ]}"#;

    fn catalog() -> ProductCatalog {
        ProductCatalog::from_json(PRODUCTS).expect("valid")
    }

    fn field(key: &str, text: &str, items: &[&str]) -> DraftField {
        DraftField {
            key: key.to_owned(),
            text: text.to_owned(),
            items: items.iter().map(|i| (*i).to_owned()).collect(),
        }
    }

    fn task(fields: Vec<DraftField>) -> Draft {
        Draft {
            id: "draft-1".to_owned(),
            ticket_type: TicketType::Task,
            title: "Move the catalogue".to_owned(),
            to_be_refined: false,
            story_points: None,
            fields,
        }
        .normalized()
    }

    fn complete_task() -> Draft {
        task(vec![
            field("context", "Needed before release.", &[]),
            field("todo", "", &["Do it"]),
            field("dependencies", "", &["N/A"]),
            field("out_of_scope", "", &["Nothing else"]),
        ])
    }

    fn story(repositories: &[&str]) -> Draft {
        Draft {
            id: "draft-2".to_owned(),
            ticket_type: TicketType::Story,
            title: "See my draft records".to_owned(),
            to_be_refined: false,
            story_points: None,
            fields: vec![
                field(
                    "story",
                    "As a steward, I want to see my drafts, so that I know what to finish.",
                    &[],
                ),
                field("context", "Stewards lose track of unfinished records.", &[]),
                field("affected_repositories", "", repositories),
                field(
                    "acceptance_criteria",
                    "",
                    &["Given a draft, when I open the list, then it is shown"],
                ),
                field("dependencies", "", &["N/A"]),
                field("out_of_scope", "", &["Nothing else"]),
            ],
        }
        .normalized()
    }

    /// A project of two repositories, and a product of one.
    const WITH_REPOSITORIES: &str = r#"{"projects": [{
        "id": "cat", "name": "Catalogue", "summary": "s", "description": "d",
        "jira": {"project_key": "CAT", "board_id": 110, "issue_types": {"story": "Story"}},
        "products": [
            {"id": "web", "name": "Web", "description": "d",
             "context": {"repo": "Org/cat-web", "paths": ["README.md"]}},
            {"id": "api", "name": "Api", "description": "d",
             "context": {"repo": "Org/cat-api", "paths": ["README.md"]}}]
    }], "products": [{
        "id": "tool", "name": "Tool", "summary": "s", "description": "d",
        "context": {"repo": "Org/tool", "paths": ["README.md"]},
        "jira": {"project_key": "IMG", "board_id": 209, "issue_types": {"story": "Story"}}
    }]}"#;

    fn with_repositories() -> ProductCatalog {
        ProductCatalog::from_json(WITH_REPOSITORIES).expect("valid")
    }

    #[test]
    fn a_draft_stored_before_the_flag_existed_loads_unchecked() {
        let stored = r#"{"id":"draft-1","ticket_type":"task","title":"Old","fields":[]}"#;
        let draft: Draft = serde_json::from_str(stored).expect("an old draft still loads");
        assert!(!draft.to_be_refined);
    }

    fn points(value: u32, reason: Option<&str>) -> StoryPoints {
        StoryPoints {
            value,
            reason: reason.map(str::to_owned),
        }
    }

    #[test]
    fn a_draft_stored_before_story_points_existed_loads_without_any() {
        let stored = r#"{"id":"draft-1","ticket_type":"story","title":"Old","fields":[]}"#;
        let draft: Draft = serde_json::from_str(stored).expect("an old draft still loads");
        assert_eq!(draft.story_points, None);
    }

    #[test]
    fn a_story_keeps_its_points_and_a_blank_reason_counts_as_none() {
        let suggested = Draft {
            story_points: Some(points(5, Some("  Touches two services.  "))),
            ..story(&[])
        };
        assert_eq!(
            suggested.normalized().story_points,
            Some(points(5, Some("Touches two services.")))
        );

        let chosen = Draft {
            story_points: Some(points(3, Some("   "))),
            ..story(&[])
        };
        assert_eq!(chosen.normalized().story_points, Some(points(3, None)));
    }

    #[test]
    fn a_task_a_bug_and_a_spike_never_keep_points() {
        for ticket_type in [TicketType::Task, TicketType::Bug, TicketType::Spike] {
            let draft = Draft {
                ticket_type,
                story_points: Some(points(3, None)),
                ..task(vec![])
            };
            assert_eq!(draft.normalized().story_points, None, "{ticket_type:?}");
        }
    }

    #[test]
    fn points_that_are_not_in_the_matrix_are_a_problem_and_missing_points_are_not() {
        let matrix = DifficultyMatrix::from_json(
            r#"{"levels": [{"points": 3, "moving_parts": {"min": 1, "max": 2}}, {"points": 5, "moving_parts": {"min": 3}}]}"#,
        )
        .expect("valid");
        let with = |value| {
            Draft {
                story_points: Some(points(value, None)),
                ..story(&[])
            }
            .normalized()
        };

        assert!(with(5).points_problems(&matrix).is_empty());
        assert!(story(&[]).points_problems(&matrix).is_empty());
        assert_eq!(
            with(4).points_problems(&matrix),
            ["4 story points is not a value of the difficulty matrix: choose another"]
        );
    }

    #[test]
    fn normalising_a_draft_keeps_its_to_be_refined_flag() {
        let flagged = Draft {
            to_be_refined: true,
            ..task(vec![])
        };
        assert!(flagged.normalized().to_be_refined);
    }

    #[test]
    fn a_story_may_name_any_of_a_projects_repositories_whatever_the_case() {
        let catalog = with_repositories();
        let project = catalog.get("cat").expect("exists");

        assert!(story(&["Org/cat-web"]).problems(project).is_empty());
        assert!(
            story(&["org/CAT-api", "Org/cat-web"])
                .problems(project)
                .is_empty()
        );
    }

    #[test]
    fn a_story_naming_a_repository_the_project_does_not_have_is_not_ready_and_says_which() {
        let catalog = with_repositories();
        let project = catalog.get("cat").expect("exists");

        let problems = story(&["Org/cat-web", "Org/tool"]).problems(project);

        assert_eq!(problems.len(), 1, "only the foreign one: {problems:?}");
        assert!(problems[0].contains("\"Org/tool\""), "{problems:?}");
        assert!(
            problems[0].contains("Org/cat-web, Org/cat-api"),
            "{problems:?}"
        );
    }

    #[test]
    fn a_story_must_write_a_repository_as_owner_slash_name() {
        let catalog = with_repositories();
        let project = catalog.get("cat").expect("exists");

        for written in [
            "cat-web",
            "Org/cat-web (the client)",
            "https://github.com/Org/cat-web",
        ] {
            assert_eq!(
                story(&[written]).problems(project).len(),
                1,
                "{written:?} is not a repository name"
            );
        }
    }

    #[test]
    fn a_products_story_can_only_name_its_own_repository() {
        let catalog = with_repositories();
        let product = catalog.get("tool").expect("exists");

        assert!(story(&["Org/tool"]).problems(product).is_empty());
        assert_eq!(story(&["Org/cat-web"]).problems(product).len(), 1);
    }

    #[test]
    fn a_repository_left_as_tbc_is_one_problem_not_two() {
        let catalog = with_repositories();
        let project = catalog.get("cat").expect("exists");

        let problems = story(&["TBC: which repositories?"]).problems(project);

        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(problems[0].contains("still has a TBC"));
    }

    #[test]
    fn a_story_with_its_affected_repositories_has_no_problems() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let draft = story(&["Health-RI/img2catalog", "Health-RI/fairdatapoint-client"]);
        assert!(draft.problems(product).is_empty());
    }

    #[test]
    fn a_story_without_affected_repositories_is_not_ready() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        assert_eq!(
            story(&[]).problems(product),
            ["Affected Repositories is empty"]
        );
        // Blank items are not content: the list is empty once they are dropped.
        assert_eq!(
            story(&["  ", ""]).problems(product),
            ["Affected Repositories is empty"]
        );
    }

    #[test]
    fn a_story_whose_affected_repositories_still_say_tbc_is_not_ready() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let problems = story(&["TBC: which repositories?"]).problems(product);
        assert_eq!(
            problems,
            ["Affected Repositories still has a TBC: fill in what is missing"]
        );
    }

    #[test]
    fn an_update_never_erases_the_affected_repositories() {
        let before = story(&["Health-RI/img2catalog"]);
        let update = story(&[]);
        let merged = update.keeping_content_of(&before);
        assert_eq!(merged.fields[2].items, ["Health-RI/img2catalog"]);
    }

    #[test]
    fn an_update_keeps_what_the_draft_held_in_every_field_it_leaves_empty() {
        let before = complete_task();
        // The model changed the context only; the rest comes back empty (or not at all).
        let update = task(vec![field(
            "context",
            "Needed before the next release.",
            &[],
        )]);
        let merged = update.keeping_content_of(&before);
        assert_eq!(merged.fields[0].text, "Needed before the next release.");
        assert_eq!(merged.fields[1..], before.fields[1..]);
    }

    #[test]
    fn an_update_can_change_content_but_never_erase_it() {
        let before = complete_task();
        let update = task(vec![
            field("context", "", &[]),
            field("todo", "", &["Do it differently", "And then this"]),
        ]);
        let merged = update.keeping_content_of(&before);
        assert_eq!(merged.fields[0].text, "Needed before release.");
        assert_eq!(
            merged.fields[1].items,
            ["Do it differently", "And then this"]
        );
    }

    #[test]
    fn an_unknown_marker_is_cleared_by_writing_the_answer_not_by_leaving_the_field_empty() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let mut before = complete_task();
        before.fields[2] = field("dependencies", "", &["TBC: is there one?"]);
        assert_eq!(before.problems(product).len(), 1);

        // An empty field cannot clear it: the marker comes back and the ticket is not ready.
        let left_empty = task(vec![field("dependencies", "", &[])]).keeping_content_of(&before);
        assert_eq!(
            left_empty.fields[2].items,
            ["TBC: is there one?"],
            "the prompt must not tell the assistant to clear a field by leaving it empty"
        );
        assert_eq!(left_empty.problems(product).len(), 1);

        // Writing the answer replaces it, and the ticket is ready.
        let answered = task(vec![field("dependencies", "", &["N/A"])]).keeping_content_of(&before);
        assert_eq!(answered.fields[2].items, ["N/A"]);
        assert!(answered.problems(product).is_empty());
    }

    #[test]
    fn an_update_that_changes_the_type_starts_from_the_new_templates_own_fields() {
        let before = complete_task();
        let as_bug = Draft {
            ticket_type: TicketType::Bug,
            ..task(vec![field("context", "It is a bug after all.", &[])])
        }
        .normalized();
        let merged = as_bug.clone().keeping_content_of(&before);
        assert_eq!(merged, as_bug);
    }

    #[test]
    fn a_draft_with_no_content_in_any_field_says_so() {
        // The title is not content: it only says what the empty card is called.
        assert!(task(vec![]).has_no_field_content());
        assert!(!task(vec![field("context", "x", &[])]).has_no_field_content());
    }

    #[test]
    fn a_complete_draft_has_no_problems() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        assert!(complete_task().problems(product).is_empty());
    }

    #[test]
    fn normalizing_keeps_the_templates_fields_in_order_and_drops_the_rest() {
        let draft = task(vec![
            field("out_of_scope", "", &["x"]),
            field("invented", "nope", &[]),
            field("context", "  spaced  ", &[]),
        ]);
        let keys: Vec<_> = draft.fields.iter().map(|f| f.key.as_str()).collect();
        assert_eq!(keys, ["context", "todo", "dependencies", "out_of_scope"]);
        assert_eq!(draft.fields[0].text, "spaced");
    }

    #[test]
    fn normalizing_puts_a_value_where_its_kind_belongs() {
        let draft = task(vec![
            field("context", "ok", &["stray item"]),
            field("todo", "stray text", &["  step  ", "   "]),
        ]);
        assert!(draft.fields[0].items.is_empty());
        assert!(draft.fields[1].text.is_empty());
        assert_eq!(draft.fields[1].items, ["step"]);
    }

    #[test]
    fn an_empty_required_field_is_a_problem() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let problems = task(vec![field("context", "ok", &[])]).problems(product);
        assert!(problems.iter().any(|p| p == "To do is empty"));
    }

    #[test]
    fn an_unknown_marker_blocks_the_draft_in_text_and_in_lists() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let mut draft = complete_task();
        draft.fields[0].text = "TBC: who owns this".to_owned();
        draft.fields[1].items = vec!["Ask TBC".to_owned()];
        let problems = draft.problems(product);
        assert_eq!(problems.len(), 2);
        assert!(problems.iter().all(|p| p.contains("TBC")));
    }

    #[test]
    fn a_missing_or_overlong_title_is_a_problem() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let mut draft = complete_task();
        draft.title = String::new();
        assert!(draft.problems(product).iter().any(|p| p.contains("title")));
        draft.title = "x".repeat(MAX_TITLE_CHARS + 1);
        assert!(draft.problems(product).iter().any(|p| p.contains("longer")));
    }

    #[test]
    fn a_type_the_project_has_no_issue_type_for_is_blocked() {
        let catalog = catalog();
        let product = catalog.get("b").expect("exists");
        let mut spike = complete_task();
        spike.ticket_type = TicketType::Spike;
        let problems = spike.normalized().problems(product);
        assert!(problems.iter().any(|p| p.contains("no spike issue type")));
    }

    #[test]
    fn an_optional_bug_field_may_stay_empty() {
        let catalog = catalog();
        let product = catalog.get("a").expect("exists");
        let bug = Draft {
            id: "d".to_owned(),
            ticket_type: TicketType::Bug,
            title: "Count is wrong".to_owned(),
            to_be_refined: false,
            story_points: None,
            fields: vec![
                field("context", "c", &[]),
                field("reproduction_steps", "", &["open", "look"]),
                field("expected", "e", &[]),
                field("actual", "a", &[]),
                field("impact", "i", &[]),
                field("environment", "production", &[]),
            ],
        }
        .normalized();
        assert!(
            bug.problems(product).is_empty(),
            "{:?}",
            bug.problems(product)
        );
    }
}
