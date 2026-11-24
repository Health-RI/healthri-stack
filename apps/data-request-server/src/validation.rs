//! Format checks shared by every section, and the problem list they report into.
//!
//! A section can be saved half-filled (a draft), so there are two separate questions: is what *is*
//! filled in well-formed ([`FieldError`]s from a section's `check_format`), and is everything
//! *required* present (the same type, from its `check_complete`, run on submit). All messages are
//! English constants here; translation comes later and only has to change this file.

use serde::Serialize;
use utoipa::ToSchema;

pub const MSG_REQUIRED: &str = "This field is required.";
pub const MSG_EMAIL: &str = "Enter an email address like name@example.org.";
pub const MSG_PHONE: &str = "Enter a phone number with country code, like +31 6 12345678.";
pub const MSG_TOO_LONG: &str = "This text is too long.";
pub const MSG_MUST_BE_YES: &str = "This must be confirmed to submit.";
pub const MSG_END_BEFORE_START: &str = "The end date cannot be before the start date.";

/// Our own bounds, not Dataverse's: the column limits in the real environment have not been read
/// yet (see the schema notes in `docs/development/data-request/index.md`). A single-line answer.
pub const SHORT_TEXT_MAX_CHARS: usize = 200;
/// A free-text answer of a few paragraphs.
pub const LONG_TEXT_MAX_CHARS: usize = 10_000;
const EMAIL_MAX_CHARS: usize = 254;
/// E.123 allows up to 15 digits in a number, and anything shorter than 7 is not a real one.
const PHONE_DIGITS: std::ops::RangeInclusive<usize> = 7..=15;

/// One thing wrong with a field, addressed by its path in the request, like `project.title`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct FieldError {
    pub field: String,
    pub message: String,
}

/// Collects the problems found while checking one section.
#[derive(Debug)]
pub struct Problems {
    section: &'static str,
    found: Vec<FieldError>,
}

impl Problems {
    #[must_use]
    pub const fn new(section: &'static str) -> Self {
        Self {
            section,
            found: Vec::new(),
        }
    }

    fn add(&mut self, field: &str, message: &str) {
        self.found.push(FieldError {
            field: format!("{}.{field}", self.section),
            message: message.to_owned(),
        });
    }

    #[must_use]
    pub fn into_vec(self) -> Vec<FieldError> {
        self.found
    }

    pub fn required<T>(&mut self, field: &str, value: &Option<T>) {
        if value.is_none() {
            self.add(field, MSG_REQUIRED);
        }
    }

    /// A required text answer: present, and not just whitespace.
    pub fn required_text(&mut self, field: &str, value: Option<&str>) {
        if value.is_none_or(|text| text.trim().is_empty()) {
            self.add(field, MSG_REQUIRED);
        }
    }

    /// A required yes/no that must be `true`, like "I confirm the information is correct".
    pub fn required_true(&mut self, field: &str, value: Option<bool>) {
        match value {
            Some(true) => {}
            None => self.add(field, MSG_REQUIRED),
            Some(false) => self.add(field, MSG_MUST_BE_YES),
        }
    }

    pub fn max_chars(&mut self, field: &str, value: Option<&str>, max: usize) {
        if value.is_some_and(|text| text.chars().count() > max) {
            self.add(field, MSG_TOO_LONG);
        }
    }

    pub fn email(&mut self, field: &str, value: Option<&str>) {
        if let Some(address) = value.filter(|address| !address.is_empty())
            && !is_email(address)
        {
            self.add(field, MSG_EMAIL);
        }
    }

    pub fn phone(&mut self, field: &str, value: Option<&str>) {
        if let Some(number) = value.filter(|number| !number.is_empty())
            && !is_phone(number)
        {
            self.add(field, MSG_PHONE);
        }
    }

    pub fn end_not_before_start(
        &mut self,
        field: &str,
        start: Option<chrono::NaiveDate>,
        end: Option<chrono::NaiveDate>,
    ) {
        if let (Some(start), Some(end)) = (start, end)
            && end < start
        {
            self.add(field, MSG_END_BEFORE_START);
        }
    }
}

/// A deliberately loose check: one `@`, something on each side, a dot in the domain, no spaces.
/// Whether the address works is for whoever sends it mail to find out.
fn is_email(address: &str) -> bool {
    if address.chars().count() > EMAIL_MAX_CHARS || address.chars().any(char::is_whitespace) {
        return false;
    }
    let mut parts = address.split('@');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(local), Some(domain), None) => {
            !local.is_empty()
                && domain.contains('.')
                && !domain.starts_with('.')
                && !domain.ends_with('.')
        }
        _ => false,
    }
}

/// A `+` country code then digits, allowing spaces, dashes and brackets between them (E.123).
fn is_phone(number: &str) -> bool {
    let Some(rest) = number.strip_prefix('+') else {
        return false;
    };
    rest.chars()
        .all(|c| c.is_ascii_digit() || matches!(c, ' ' | '-' | '(' | ')'))
        && PHONE_DIGITS.contains(&rest.chars().filter(char::is_ascii_digit).count())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_ordinary_emails_and_rejects_malformed_ones() {
        for ok in ["a@b.nl", "first.last@sub.example.org"] {
            assert!(is_email(ok), "{ok}");
        }
        for bad in [
            "", "a", "a@b", "@b.nl", "a@@b.nl", "a b@c.nl", "a@.nl", "a@b.", "a@b@c.nl",
        ] {
            assert!(!is_email(bad), "{bad}");
        }
    }

    #[test]
    fn accepts_international_numbers_and_rejects_the_rest() {
        for ok in ["+31612345678", "+31 6 1234 5678", "+1 (555) 123-4567"] {
            assert!(is_phone(ok), "{ok}");
        }
        for bad in [
            "0612345678",
            "+31",
            "+31 6 12",
            "+31abc12345678",
            "+1234567890123456",
        ] {
            assert!(!is_phone(bad), "{bad}");
        }
    }

    #[test]
    fn problems_are_addressed_by_section_and_field() {
        let mut problems = Problems::new("project");
        problems.required_text("title", Some("   "));
        problems.required("purpose", &None::<u8>);
        problems.required_true("confirmed", Some(false));
        let found = problems.into_vec();
        assert_eq!(
            found.iter().map(|p| p.field.as_str()).collect::<Vec<_>>(),
            ["project.title", "project.purpose", "project.confirmed"]
        );
        assert_eq!(found[2].message, MSG_MUST_BE_YES);
    }

    #[test]
    fn counts_characters_not_bytes() {
        let mut problems = Problems::new("s");
        problems.max_chars("f", Some("ééé"), 3);
        assert!(problems.into_vec().is_empty());
        let mut problems = Problems::new("s");
        problems.max_chars("f", Some("éééé"), 3);
        assert_eq!(problems.into_vec().len(), 1);
    }

    #[test]
    fn rejects_an_end_date_before_the_start() {
        let day = |d| chrono::NaiveDate::from_ymd_opt(2026, 5, d);
        let mut problems = Problems::new("approvals");
        problems.end_not_before_start("project_end", day(10), day(9));
        assert_eq!(problems.into_vec().len(), 1);
        let mut problems = Problems::new("approvals");
        problems.end_not_before_start("project_end", day(10), day(10));
        assert!(problems.into_vec().is_empty());
    }
}
