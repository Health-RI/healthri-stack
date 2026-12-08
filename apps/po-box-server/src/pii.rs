//! A heuristic for text that may hold personal data, run on what a Product Owner is about to send
//! to the assistant.
//!
//! It looks for four things that have a recognisable shape: an email address, an IBAN (checked
//! with its own checksum), a Dutch BSN (checked with the "elfproef") and a phone number. It is a
//! warning, not a guarantee: it cannot see a name or a diagnosis, and it will occasionally flag a
//! number that is only a number. That is why the answer to a flag is a question to the person
//! (see `chat`), never a refusal, and why the standing notice in the chat still matters.

use serde::Serialize;
use utoipa::ToSchema;

/// The kinds of personal data [`find`] recognises.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PersonalDataKind {
    Email,
    Iban,
    Bsn,
    Phone,
}

const BSN_DIGITS: usize = 9;
/// The weights of the "elfproef": the last digit counts negatively.
const BSN_WEIGHTS: [i64; BSN_DIGITS] = [9, 8, 7, 6, 5, 4, 3, 2, -1];
const IBAN_MIN_CHARS: usize = 15;
const IBAN_MAX_CHARS: usize = 34;
const IBAN_MODULUS: u32 = 97;
/// What an IBAN's checksum must leave when its first four characters are moved to the end.
const IBAN_REMAINDER: u32 = 1;
const PHONE_MIN_DIGITS_INTERNATIONAL: usize = 9;
const PHONE_MAX_DIGITS: usize = 15;
const PHONE_DIGITS_NATIONAL: usize = 10;

/// Which kinds of personal data `text` appears to contain, each once, in a fixed order.
#[must_use]
pub fn find(text: &str) -> Vec<PersonalDataKind> {
    let mut kinds = Vec::new();
    if has_email(text) {
        kinds.push(PersonalDataKind::Email);
    }
    if has_iban(text) {
        kinds.push(PersonalDataKind::Iban);
    }
    if has_bsn(text) {
        kinds.push(PersonalDataKind::Bsn);
    }
    if has_phone(text) {
        kinds.push(PersonalDataKind::Phone);
    }
    kinds
}

fn has_email(text: &str) -> bool {
    text.split_whitespace().any(|token| {
        let token = token.trim_matches(|c: char| !(c.is_alphanumeric() || c == '@'));
        let Some((local, domain)) = token.split_once('@') else {
            return false;
        };
        let labels: Vec<&str> = domain.split('.').collect();
        !local.is_empty()
            && labels.len() >= 2
            && labels.iter().all(|label| !label.is_empty())
            && labels
                .last()
                .is_some_and(|tld| tld.len() >= 2 && tld.chars().all(char::is_alphabetic))
    })
}

/// Whether `candidate` (no spaces) is an IBAN: its shape and its checksum.
fn is_iban(candidate: &str) -> bool {
    let chars: Vec<char> = candidate.chars().collect();
    if !(IBAN_MIN_CHARS..=IBAN_MAX_CHARS).contains(&chars.len()) {
        return false;
    }
    let shaped = chars[..2].iter().all(char::is_ascii_uppercase)
        && chars[2..4].iter().all(char::is_ascii_digit)
        && chars[4..].iter().all(char::is_ascii_alphanumeric);
    if !shaped {
        return false;
    }
    let mut remainder = 0_u32;
    for c in chars[4..].iter().chain(&chars[..4]) {
        // Letters count as two digits: A is 10, Z is 35.
        let value = c.to_digit(36).unwrap_or(0);
        remainder = if value >= 10 {
            (remainder * 100 + value) % IBAN_MODULUS
        } else {
            (remainder * 10 + value) % IBAN_MODULUS
        };
    }
    remainder == IBAN_REMAINDER
}

fn has_iban(text: &str) -> bool {
    let tokens: Vec<&str> = text.split_whitespace().collect();
    (0..tokens.len()).any(|start| {
        // An IBAN is often written in groups of four, so try it joined across a few tokens.
        let mut joined = String::new();
        tokens[start..].iter().any(|token| {
            if !token.chars().all(|c| c.is_ascii_alphanumeric())
                || joined.len() + token.len() > IBAN_MAX_CHARS
            {
                return false;
            }
            joined.push_str(token);
            is_iban(&joined)
        })
    })
}

fn passes_elfproef(digits: &[u32]) -> bool {
    let sum: i64 = digits
        .iter()
        .zip(BSN_WEIGHTS)
        .map(|(digit, weight)| i64::from(*digit) * weight)
        .sum();
    sum % 11 == 0 && digits.iter().any(|digit| *digit != 0)
}

fn has_bsn(text: &str) -> bool {
    let mut run: Vec<u32> = Vec::new();
    // A trailing non-digit closes the last run.
    for c in text.chars().chain(std::iter::once(' ')) {
        if let Some(digit) = c.to_digit(10) {
            run.push(digit);
        } else {
            if run.len() == BSN_DIGITS && passes_elfproef(&run) {
                return true;
            }
            run.clear();
        }
    }
    false
}

/// Whether a run of digits (written with spaces, dashes or dots between groups) is a phone number.
fn looks_like_phone(digits: &[u32], international: bool) -> bool {
    if international {
        return (PHONE_MIN_DIGITS_INTERNATIONAL..=PHONE_MAX_DIGITS).contains(&digits.len());
    }
    match digits {
        // 00 31 6 ...: the international prefix written as zeros.
        [0, 0, ..] => (PHONE_DIGITS_NATIONAL..=PHONE_MAX_DIGITS).contains(&digits.len()),
        // 06 12345678, 020 1234567: a national number is ten digits and starts with a single 0.
        [0, ..] => digits.len() == PHONE_DIGITS_NATIONAL,
        _ => false,
    }
}

fn has_phone(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let international = chars[i] == '+' && chars.get(i + 1).is_some_and(char::is_ascii_digit);
        if !chars[i].is_ascii_digit() && !international {
            i += 1;
            continue;
        }
        let mut j = if international { i + 1 } else { i };
        let mut digits: Vec<u32> = Vec::new();
        loop {
            while let Some(digit) = chars.get(j).and_then(|c| c.to_digit(10)) {
                digits.push(digit);
                j += 1;
            }
            // Groups of digits joined by one separator, with the area code optionally in
            // brackets, belong to the same number: `+1 (555) 123-4567`.
            let mut next = j;
            if chars.get(next) == Some(&')') {
                next += 1;
            }
            if matches!(chars.get(next), Some(' ' | '-' | '.')) {
                next += 1;
            }
            if chars.get(next) == Some(&'(') {
                next += 1;
            }
            if next > j && chars.get(next).is_some_and(char::is_ascii_digit) {
                j = next;
            } else {
                break;
            }
        }
        if looks_like_phone(&digits, international) {
            return true;
        }
        i = j.max(i + 1);
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use PersonalDataKind::{Bsn, Email, Iban, Phone};

    #[test]
    fn ordinary_ticket_text_is_not_flagged() {
        for text in [
            "Move the catalogue to the new hosting before the 2026-11-24 release",
            "The Metadata Point client shows 1234567890 datasets on version 1.2.3",
            "See IMPL-100 and the dataset count (n=12345)",
            "It runs on port 8094 and takes 3.5 seconds",
            "Contact the team at the usual place",
            "",
        ] {
            assert_eq!(find(text), vec![], "{text}");
        }
    }

    #[test]
    fn finds_an_email_address_however_it_is_wrapped() {
        for text in [
            "mail jan@example.org please",
            "(jan.de.vries@umc.example.nl)",
            "<a@b.co>.",
        ] {
            assert_eq!(find(text), vec![Email], "{text}");
        }
        for text in ["@mention", "user@localhost", "a@b.c", "trailing@"] {
            assert!(!find(text).contains(&Email), "{text}");
        }
    }

    #[test]
    fn finds_an_iban_by_its_checksum_written_with_or_without_spaces() {
        // An IBAN's digits can also look like a phone number, so it may be flagged as both.
        for text in [
            "pay NL91 ABNA 0417 1643 00 today",
            "NL91ABNA0417164300",
            "DE89 3704 0044 0532 0130 00",
        ] {
            assert!(find(text).contains(&Iban), "{text}");
        }
        // Right shape, wrong checksum: not an IBAN.
        assert!(!find("NL92 ABNA 0417 1643 00").contains(&Iban));
    }

    #[test]
    fn finds_a_bsn_by_the_elfproef_and_only_as_a_whole_number() {
        assert_eq!(find("BSN 111222333"), vec![Bsn]);
        // Nine digits that fail the check, and nine digits inside a longer number.
        assert_eq!(find("id 123456789"), vec![]);
        assert_eq!(find("1111222333"), vec![]);
        assert_eq!(find("000000000"), vec![]);
    }

    #[test]
    fn finds_phone_numbers_in_the_usual_notations() {
        for text in [
            "call +31 6 12345678",
            "call +31612345678",
            "call 06-12345678",
            "call 0612345678",
            "call 020 123 4567",
            "call 0031 6 12345678",
            "call +1 (555) 123-4567",
        ] {
            assert!(find(text).contains(&Phone), "{text}");
        }
    }

    #[test]
    fn reports_each_kind_once_in_a_fixed_order() {
        let text = "jan@example.org, 06-12345678, again 06-87654321, BSN 111222333";
        assert_eq!(find(text), vec![Email, Bsn, Phone]);
    }
}
