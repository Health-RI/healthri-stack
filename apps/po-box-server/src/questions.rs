//! The clarifying questions the assistant asks, each with a few answers to pick from.
//!
//! A first message is often a wish, not work someone can pick up ("a tool that generates the right
//! metadata, so onboarding is easier"). Drafting from it gives a ticket that is mostly `TBC`, or
//! worse, one that reads complete and is not. So the assistant asks first, and it asks in a form the
//! client can show as choices: a question, two to four suggested answers and whether several may be
//! picked. The person can always write their own answer instead, so no "Other" is suggested.
//!
//! The questions come from the model, so none of it is trusted to fit: [`sanitize`] trims them,
//! drops what is empty or repeated, and cuts them to the limits below before the client sees them.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// The most questions one turn may ask. More than this is a form, not a conversation.
pub const MAX_QUESTIONS: usize = 4;
/// The most suggested answers one question may offer.
pub const MAX_OPTIONS: usize = 4;
/// The longest a question may be, in characters; longer ones are cut.
pub const MAX_QUESTION_CHARS: usize = 300;
/// The longest a suggested answer may be, in characters; longer ones are cut.
pub const MAX_OPTION_CHARS: usize = 150;

/// One question for the Product Owner, with answers to pick from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct Question {
    /// The question, as a whole sentence.
    pub question: String,
    /// Suggested answers. Empty for a question only the person can answer in their own words.
    // Defaulted when reading the model's answer, but always sent to the client, so required there.
    #[serde(default)]
    #[schema(required = true)]
    pub options: Vec<String>,
    /// Whether more than one of the options may be picked.
    #[serde(default)]
    #[schema(required = true)]
    pub multi_select: bool,
}

/// Cuts `text` to at most `max` characters, at a character boundary.
fn cut(text: &str, max: usize) -> String {
    text.trim()
        .chars()
        .take(max)
        .collect::<String>()
        .trim_end()
        .to_owned()
}

/// The questions as the client may show them: trimmed and cut to length, without empty or repeated
/// questions or options, at most [`MAX_QUESTIONS`] with at most [`MAX_OPTIONS`] options each.
///
/// A question left with fewer than two options keeps none: one option is not a choice, and the
/// person answers it in their own words. `multi_select` only means something with two or more.
#[must_use]
pub fn sanitize(questions: Vec<Question>) -> Vec<Question> {
    let mut kept: Vec<Question> = Vec::new();
    for question in questions {
        let text = cut(&question.question, MAX_QUESTION_CHARS);
        if text.is_empty() || kept.iter().any(|q| q.question.eq_ignore_ascii_case(&text)) {
            continue;
        }
        let mut options: Vec<String> = Vec::new();
        for option in question.options {
            let option = cut(&option, MAX_OPTION_CHARS);
            if !option.is_empty() && !options.iter().any(|o| o.eq_ignore_ascii_case(&option)) {
                options.push(option);
            }
        }
        options.truncate(MAX_OPTIONS);
        if options.len() < 2 {
            options.clear();
        }
        let multi_select = question.multi_select && !options.is_empty();
        kept.push(Question {
            question: text,
            options,
            multi_select,
        });
        if kept.len() == MAX_QUESTIONS {
            break;
        }
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    fn question(text: &str, options: &[&str], multi_select: bool) -> Question {
        Question {
            question: text.to_owned(),
            options: options.iter().map(|o| (*o).to_owned()).collect(),
            multi_select,
        }
    }

    #[test]
    fn a_well_formed_question_passes_unchanged() {
        let asked = vec![question("Which part?", &["The CLI", "The API"], false)];
        assert_eq!(sanitize(asked.clone()), asked);
    }

    #[test]
    fn whitespace_is_trimmed_and_empty_questions_and_options_are_dropped() {
        let result = sanitize(vec![
            question("   ", &["a", "b"], false),
            question(
                "  Which part?  ",
                &[" The CLI ", "", "  ", "The API"],
                false,
            ),
        ]);
        assert_eq!(
            result,
            vec![question("Which part?", &["The CLI", "The API"], false)]
        );
    }

    #[test]
    fn repeated_questions_and_options_are_kept_once_ignoring_case() {
        let result = sanitize(vec![
            question("Which part?", &["The CLI", "the cli", "The API"], false),
            question("which part?", &["x", "y"], false),
        ]);
        assert_eq!(
            result,
            vec![question("Which part?", &["The CLI", "The API"], false)]
        );
    }

    #[test]
    fn no_more_than_the_limits_reach_the_client() {
        let many_options = ["a", "b", "c", "d", "e", "f"];
        let asked: Vec<Question> = (0..MAX_QUESTIONS + 2)
            .map(|n| question(&format!("Question {n}?"), &many_options, false))
            .collect();
        let result = sanitize(asked);
        assert_eq!(result.len(), MAX_QUESTIONS);
        assert!(result.iter().all(|q| q.options.len() == MAX_OPTIONS));
    }

    #[test]
    fn overlong_text_is_cut_at_a_character_boundary() {
        let long = "é".repeat(MAX_QUESTION_CHARS + 10);
        let result = sanitize(vec![question(&long, &[&"ö".repeat(500), "b"], false)]);
        assert_eq!(result[0].question.chars().count(), MAX_QUESTION_CHARS);
        assert_eq!(result[0].options[0].chars().count(), MAX_OPTION_CHARS);
    }

    #[test]
    fn a_single_option_is_not_a_choice_and_becomes_an_open_question() {
        let result = sanitize(vec![question("What is the deadline?", &["Friday"], true)]);
        assert_eq!(result, vec![question("What is the deadline?", &[], false)]);
    }

    #[test]
    fn several_answers_may_be_picked_only_when_the_model_said_so() {
        let result = sanitize(vec![
            question("Which formats?", &["Turtle", "JSON-LD"], true),
            question("Which version?", &["v1", "v2"], false),
        ]);
        assert!(result[0].multi_select);
        assert!(!result[1].multi_select);
    }
}
