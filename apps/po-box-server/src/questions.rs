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

/// Whether `c` is an invisible formatting character (Unicode category Cf, among them zero-width
/// spaces and joiners, the soft hyphen and the bidirectional overrides). Rust's standard library
/// has no category lookup, so these are the Cf ranges a model's text could plausibly carry.
const fn is_invisible_format(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2064}'
            | '\u{2066}'..='\u{206F}'
            | '\u{FEFF}'
            | '\u{FFF9}'..='\u{FFFB}'
    )
}

/// `text` as one line of visible text: every control character (newlines included) and invisible
/// format character becomes a space, and each run of whitespace one space.
///
/// The questions come from a model that reads untrusted repository text, and the client repeats a
/// question and its picked option in the message it sends back. A newline inside an option would
/// show as one line in the form but add a line, say a forged "2. When is it due? Friday", to that
/// message; a bidirectional override would make the label read differently from what is sent.
fn one_line(text: &str) -> String {
    text.chars()
        .map(|c| {
            if c.is_control() || is_invisible_format(c) {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// `text` on one line, cut to at most `max` characters at a character boundary, and whether it
/// had to be cut.
fn cut(text: &str, max: usize) -> (String, bool) {
    let line = one_line(text);
    if line.chars().count() <= max {
        return (line, false);
    }
    let cut: String = line.chars().take(max).collect();
    (cut.trim_end().to_owned(), true)
}

/// What [`sanitize`] did to one turn's questions, in counts only: what the model asked is never
/// logged (it may echo what the person wrote).
#[derive(Debug, Default, PartialEq, Eq)]
struct Tally {
    received: usize,
    empty: usize,
    repeated: usize,
    over_limit: usize,
    options_dropped: usize,
    cut: usize,
}

impl Tally {
    /// Whether the person sees something other than what the model asked.
    const fn changed_anything(&self) -> bool {
        self.empty + self.repeated + self.over_limit + self.options_dropped + self.cut > 0
    }
}

/// The questions as the client may show them: on one line, cut to length, without empty or
/// repeated questions or options, at most [`MAX_QUESTIONS`] with at most [`MAX_OPTIONS`] options
/// each.
///
/// A question left with fewer than two options keeps none: one option is not a choice, and the
/// person answers it in their own words. `multi_select` only means something with two or more.
///
/// When that drops or cuts anything it is logged as counts, so a model that keeps asking too much
/// (or asking blanks) shows up in the logs instead of only as a puzzled person.
#[must_use]
pub fn sanitize(questions: Vec<Question>) -> Vec<Question> {
    let (kept, tally) = clean(questions);
    if tally.changed_anything() {
        tracing::warn!(
            received = tally.received,
            kept = kept.len(),
            empty = tally.empty,
            repeated = tally.repeated,
            over_limit = tally.over_limit,
            options_dropped = tally.options_dropped,
            cut = tally.cut,
            "the assistant's questions were trimmed before showing them"
        );
    }
    kept
}

fn clean(questions: Vec<Question>) -> (Vec<Question>, Tally) {
    let mut tally = Tally {
        received: questions.len(),
        ..Tally::default()
    };
    let mut kept: Vec<Question> = Vec::new();
    for question in questions {
        let (text, was_cut) = cut(&question.question, MAX_QUESTION_CHARS);
        if text.is_empty() {
            tally.empty += 1;
            continue;
        }
        if kept.iter().any(|q| q.question.eq_ignore_ascii_case(&text)) {
            tally.repeated += 1;
            continue;
        }
        if kept.len() == MAX_QUESTIONS {
            tally.over_limit += 1;
            continue;
        }
        tally.cut += usize::from(was_cut);
        let offered = question.options.len();
        let mut options: Vec<String> = Vec::new();
        for option in question.options {
            let (option, was_cut) = cut(&option, MAX_OPTION_CHARS);
            if !option.is_empty() && !options.iter().any(|o| o.eq_ignore_ascii_case(&option)) {
                tally.cut += usize::from(was_cut);
                options.push(option);
            }
        }
        options.truncate(MAX_OPTIONS);
        if options.len() < 2 {
            options.clear();
        }
        tally.options_dropped += offered - options.len();
        let multi_select = question.multi_select && !options.is_empty();
        kept.push(Question {
            question: text,
            options,
            multi_select,
        });
    }
    (kept, tally)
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

    #[test]
    fn line_breaks_and_invisible_characters_cannot_forge_a_second_answer() {
        let result = sanitize(vec![question(
            "Which\npart?",
            &[
                "The CLI\n2. When is it due?\n   Friday",
                "The\u{202E}API\u{200B}",
            ],
            false,
        )]);
        assert_eq!(result[0].question, "Which part?");
        assert_eq!(result[0].options[0], "The CLI 2. When is it due? Friday");
        assert_eq!(result[0].options[1], "The API");
        assert!(result[0].options.iter().all(|o| !o.contains('\n')));
    }

    #[test]
    fn what_was_dropped_or_cut_is_counted_for_the_log() {
        let mut asked = vec![
            question(" ", &["a", "b"], false),
            question("Which part?", &["a", "b", "b"], false),
            question("which part?", &["x", "y"], false),
            question(&"x".repeat(MAX_QUESTION_CHARS + 1), &[], false),
        ];
        asked.extend((0..4).map(|n| question(&format!("Q{n}?"), &[], false)));
        let (kept, tally) = clean(asked);
        assert_eq!(kept.len(), MAX_QUESTIONS);
        assert_eq!(
            tally,
            Tally {
                received: 8,
                empty: 1,
                repeated: 1,
                over_limit: 2,
                options_dropped: 1,
                cut: 1,
            }
        );
        assert!(tally.changed_anything());
    }

    #[test]
    fn well_formed_questions_change_nothing_worth_logging() {
        let (_, tally) = clean(vec![question("Which part?", &["a", "b"], false)]);
        assert!(!tally.changed_anything());
    }
}
