//! The ticket templates, defined once.
//!
//! The Implementation Team agreed one structure per ticket type. Everything that needs to know
//! it reads it from here: the prompt that tells the model which fields to write, the validation
//! of a draft before it is sent to Jira, the Jira description, and the client, which shows the
//! empty template before anything is drafted (through `GET /templates`).
//!
//! Field `key`s are the wire names a draft uses; `label`s are what a person reads, and what the
//! Jira description prints in front of each value.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// The four kinds of ticket the team writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TicketType {
    Spike,
    Task,
    Story,
    Bug,
}

impl TicketType {
    pub const ALL: [Self; 4] = [Self::Spike, Self::Task, Self::Story, Self::Bug];

    /// The name the company's Jira gives this kind of ticket. Every Jira project the Implementation
    /// Team and its partners use (CAT, IMPL, IMG, FDP, GDIWP3, WP4, HDAB, PID, EUCAIM, AAI, ARCH)
    /// has these four issue types under these names (read from Jira on 2026-12-15), so a product
    /// does not configure them. A project added later needs the same four, or Jira refuses the
    /// ticket with its own message when it is created.
    #[must_use]
    pub const fn jira_issue_type(self) -> &'static str {
        match self {
            Self::Spike => "Spike",
            Self::Task => "Task",
            Self::Story => "Story",
            Self::Bug => "Bug",
        }
    }
}

/// How a field's value is shaped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum FieldKind {
    /// One or more paragraphs.
    Text,
    /// A single line.
    Line,
    /// A bulleted list, one item per entry.
    List,
    /// A numbered list, one step per entry.
    Steps,
}

/// One field of a template.
#[derive(Debug, Serialize, ToSchema)]
pub struct FieldSpec {
    pub key: &'static str,
    pub label: &'static str,
    pub kind: FieldKind,
    /// An optional field may stay empty; every other field must have content.
    pub optional: bool,
    /// What goes in the field, for the person and for the model.
    pub hint: &'static str,
}

/// The structure of one ticket type.
#[derive(Debug, Serialize, ToSchema)]
pub struct Template {
    pub ticket_type: TicketType,
    pub label: &'static str,
    /// When this type, and not another, is the right one.
    pub when_to_use: &'static str,
    #[schema(value_type = Vec<FieldSpec>)]
    pub fields: &'static [FieldSpec],
}

const fn field(
    key: &'static str,
    label: &'static str,
    kind: FieldKind,
    optional: bool,
    hint: &'static str,
) -> FieldSpec {
    FieldSpec {
        key,
        label,
        kind,
        optional,
        hint,
    }
}

/// The key of a story's Affected Repositories field. Draft validation reads it to check each item
/// against the product's repositories, so the template and the check name it once.
pub const AFFECTED_REPOSITORIES: &str = "affected_repositories";
const NO_DEPENDENCIES_HINT: &str = "what must be available first, \"N/A\" if none";

pub static TEMPLATES: [Template; 4] = [
    Template {
        ticket_type: TicketType::Spike,
        label: "Spike",
        when_to_use: "The answer to a question is unknown and needs timeboxed investigation. The output is knowledge (a document, a recommendation), not shipped functionality.",
        fields: &[
            field(
                "context",
                "Context",
                FieldKind::Text,
                false,
                "why the investigation is needed and the relevant background",
            ),
            field(
                "question",
                "Question",
                FieldKind::Text,
                false,
                "the one clear question this spike answers",
            ),
            field(
                "expected_output",
                "Expected output",
                FieldKind::Text,
                false,
                "the concrete deliverable; if it has several requirements, put one per line",
            ),
            field(
                "dependencies",
                "Dependencies",
                FieldKind::List,
                false,
                NO_DEPENDENCIES_HINT,
            ),
            field(
                "out_of_scope",
                "Out of scope",
                FieldKind::List,
                false,
                "what this spike explicitly does not cover",
            ),
            field(
                "timebox",
                "Timebox",
                FieldKind::Line,
                false,
                "x hours / y days. Always set; a spike without a timebox is not allowed",
            ),
        ],
    },
    Template {
        ticket_type: TicketType::Task,
        label: "Task",
        when_to_use: "A known piece of work with concrete steps to execute (technical or organisational) that is not a user-facing story. If the title says to write down steps or the description says to execute something, it is a task, not a story.",
        fields: &[
            field(
                "context",
                "Context",
                FieldKind::Text,
                false,
                "why this work is needed and what happens without it",
            ),
            field(
                "todo",
                "To do",
                FieldKind::List,
                false,
                "concrete, executable steps, one per item",
            ),
            field(
                "dependencies",
                "Dependencies",
                FieldKind::List,
                false,
                NO_DEPENDENCIES_HINT,
            ),
            field(
                "out_of_scope",
                "Out of scope",
                FieldKind::List,
                false,
                "what is explicitly not part of this task",
            ),
        ],
    },
    Template {
        ticket_type: TicketType::Story,
        label: "User story",
        when_to_use: "Delivers value to an identifiable user. It needs a user, an action and a benefit, and testable acceptance criteria.",
        fields: &[
            field(
                "story",
                "User story",
                FieldKind::Line,
                false,
                "exactly \"As a [user], I want to [action], so that [benefit]\"",
            ),
            field(
                "context",
                "Context",
                FieldKind::Text,
                false,
                "background, scope decisions, where designs or earlier decisions live (in words, no links)",
            ),
            field(
                AFFECTED_REPOSITORIES,
                "Affected Repositories",
                FieldKind::List,
                false,
                "every repository this story changes, as owner/name, one per item, chosen from the repositories named at the top of the instructions; a product is one repository, so that one",
            ),
            field(
                "acceptance_criteria",
                "Acceptance criteria",
                FieldKind::List,
                false,
                "actionable checks, each \"Given ..., when [a concrete action], then [an observable result]\"; include sign-offs by a named role",
            ),
            field(
                "dependencies",
                "Dependencies",
                FieldKind::List,
                false,
                NO_DEPENDENCIES_HINT,
            ),
            field(
                "out_of_scope",
                "Out of scope",
                FieldKind::List,
                false,
                "what is explicitly not part of this story",
            ),
        ],
    },
    Template {
        ticket_type: TicketType::Bug,
        label: "Bug",
        when_to_use: "Existing behaviour deviates from what is expected.",
        fields: &[
            field(
                "context",
                "Context",
                FieldKind::Text,
                false,
                "short overview of what is wrong and where, including the component and environment (browser, production or test)",
            ),
            field(
                "reproduction_steps",
                "Reproduction steps",
                FieldKind::Steps,
                false,
                "ordered steps someone else can follow",
            ),
            field(
                "expected",
                "Expected behaviour",
                FieldKind::Text,
                false,
                "what should happen",
            ),
            field(
                "actual",
                "Actual behaviour",
                FieldKind::Text,
                false,
                "what happens instead, with concrete values where known",
            ),
            field(
                "possible_solution",
                "Possible solution",
                FieldKind::Text,
                true,
                "only if known or suspected",
            ),
            field(
                "impact",
                "Impact",
                FieldKind::Text,
                false,
                "who is affected and how severe it is",
            ),
            field(
                "environment",
                "Environment",
                FieldKind::Line,
                true,
                "component, browser or version, only if known",
            ),
        ],
    },
];

/// The template for a ticket type. There is one for every [`TicketType`], which the tests check.
///
/// # Panics
///
/// Never in practice: `TEMPLATES` holds one entry per type.
#[must_use]
pub fn template_for(ticket_type: TicketType) -> &'static Template {
    TEMPLATES
        .iter()
        .find(|template| template.ticket_type == ticket_type)
        .unwrap_or_else(|| unreachable!("TEMPLATES has an entry for every TicketType"))
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn every_ticket_type_has_exactly_one_template() {
        for ticket_type in TicketType::ALL {
            let count = TEMPLATES
                .iter()
                .filter(|template| template.ticket_type == ticket_type)
                .count();
            assert_eq!(count, 1, "{ticket_type:?}");
        }
    }

    #[test]
    fn field_keys_are_unique_within_a_template() {
        for template in &TEMPLATES {
            let keys: HashSet<_> = template.fields.iter().map(|f| f.key).collect();
            assert_eq!(keys.len(), template.fields.len(), "{}", template.label);
        }
    }

    #[test]
    fn only_the_bug_template_has_optional_fields() {
        for template in &TEMPLATES {
            let optional = template.fields.iter().any(|f| f.optional);
            assert_eq!(
                optional,
                template.ticket_type == TicketType::Bug,
                "{}",
                template.label
            );
        }
    }

    #[test]
    fn a_spike_always_has_a_timebox() {
        let spike = template_for(TicketType::Spike);
        let timebox = spike.fields.iter().find(|f| f.key == "timebox");
        assert!(timebox.is_some_and(|f| !f.optional));
    }

    #[test]
    fn a_story_names_the_affected_repositories_after_the_context_and_requires_them() {
        let story = template_for(TicketType::Story);
        let keys: Vec<_> = story.fields.iter().map(|f| f.key).collect();
        let context = keys.iter().position(|key| *key == "context");
        let repositories = keys.iter().position(|key| *key == "affected_repositories");
        assert_eq!(repositories, context.map(|at| at + 1), "{keys:?}");

        let spec = &story.fields[repositories.expect("the story has the field")];
        assert_eq!(spec.label, "Affected Repositories");
        // A story can touch several repositories, so it is a list, and it is never optional.
        assert_eq!(spec.kind, FieldKind::List);
        assert!(!spec.optional);
    }

    #[test]
    fn only_a_story_names_affected_repositories() {
        for template in &TEMPLATES {
            let has = template
                .fields
                .iter()
                .any(|f| f.key == "affected_repositories");
            assert_eq!(
                has,
                template.ticket_type == TicketType::Story,
                "{}",
                template.label
            );
        }
    }

    #[test]
    fn a_story_asks_for_acceptance_criteria() {
        let story = template_for(TicketType::Story);
        assert!(story.fields.iter().any(|f| f.key == "acceptance_criteria"));
    }

    #[test]
    fn each_ticket_type_has_the_name_jira_gives_it() {
        let names: Vec<&str> = TicketType::ALL
            .iter()
            .map(|ticket_type| ticket_type.jira_issue_type())
            .collect();

        assert_eq!(names, ["Spike", "Task", "Story", "Bug"]);
    }

    #[test]
    fn ticket_types_serialize_as_snake_case() {
        let json = serde_json::to_string(&TicketType::Story).expect("serializes");
        assert_eq!(json, "\"story\"");
    }
}
